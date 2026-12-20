import React, { useState, useEffect, useId, useMemo, useRef, useCallback } from 'react';
import {
  BarChart3,
  Search,
  Printer,
  RefreshCw,
  Clock,
  TrendingUp,
  Layers,
  ExternalLink,
  ChevronRight,
  AlertTriangle,
  Download,
  Flame,
  CalendarClock,
  Calendar,
  TrendingDown,
  Minus,
  ChevronDown,
  Tag,
  X,
  Link2,
  Check,
  ArrowUpRight,
} from 'lucide-react';
import {
  getStatistics,
  getStatisticsIncidents,
  type StatisticsIncidentItem,
} from '../services/api';
import {
  PupilProfileModal,
  type PupilHistoryEntryType,
  type PupilHistoryFilter,
} from './PupilProfileModal';
import { BEHAVIOR_TAG_TARGET_LABELS } from './BehaviorTagPicker';
import {
  Button,
  Chip,
  EmptyState,
  FormField,
  IconButton,
  InfoPopover,
  LiveRegion,
  Meter,
  Skeleton,
  SortableHeader,
  StackedBar,
  formatCountStatus,
  type ChipTone,
} from './ui';
import { withViewTransition } from '../lib/viewTransition';
import { SCHOOL_NAME } from '../lib/school';
import { escapeCsvCell } from '../lib/csvExport';
import type { BehaviorTagTargetType, SchoolClass, User } from '../types';

export interface CardsSummaryTotals {
  green: number;
  yellow: number;
  red: number;
  cooldown: number;
  timeout: number;
  total: number;
}

export interface IncidentByDayOfWeek {
  day: number;
  dayName: string;
  count: number;
}

export interface IncidentByPeriod {
  period: number;
  label: string;
  time: string;
  count: number;
}

export interface ClassBreakdownItem {
  classId: number;
  className: string;
  grade: number;
  pupilCount: number;
  green: number;
  yellow: number;
  red: number;
  cooldown: number;
  timeout: number;
  totalCards: number;
  totalIncidents: number;
}

export interface PupilCardStat {
  id: number;
  fullName: string;
  classId: number;
  className: string;
  grade: number;
  green: number;
  yellow: number;
  red: number;
  timeout: number;
  cooldown: number;
  total: number;
  /** 14-day trend: incidents in the last 14 days vs. the 14 days before. */
  trend14d?: { prev: number; curr: number; delta: number };
  /** Behavior stage (Mahnstufe ladder) derived from the counts. */
  stage?: { level: number; title: string; type: string } | null;
  /** Latest pädagogische Maßnahme (behavior stage action), if any. */
  lastAction?: {
    date: string;
    stageLevel: number;
    stageTitle: string;
    status: string;
    notes: string | null;
    tagLabel?: string | null;
  } | null;
}

export interface TagBreakdownItem {
  tagId: string;
  targetType: BehaviorTagTargetType;
  label: string;
  isActive: boolean;
  count: number;
}

export interface StatData {
  classes: Array<{ id: number; name: string; grade: number }>;
  /** Dashboard metadata, e.g. the last successful WebUntis sync and active date range. */
  meta?: {
    lastUntisSyncAt: string | null;
    dateRange?: { startDate: string | null; endDate: string | null } | null;
  };
  cardsSummary?: {
    totals: CardsSummaryTotals;
    incidentsByDayOfWeek: IncidentByDayOfWeek[];
    incidentsByPeriod: IncidentByPeriod[];
    /** Weekday × period matrix, 5 rows (Mo–Fr) × 6 columns (1.–6. Stunde). */
    incidentsByDayPeriod?: number[][];
  };
  classBreakdown?: ClassBreakdownItem[];
  pupilCardStats?: PupilCardStat[];
  tagBreakdown?: TagBreakdownItem[];
  /** Confirmed ranks per pupil — feeds the Rang column (display only, no decision text). */
  pupils?: Array<{ id: number; fullName: string; conferenceDecision?: { rank: string } | null }>;
}

export interface SchoolStatisticsProps {
  initialClassId?: number | null;
  /** Controlled active scope from App/ClassNavBar ('all' or a numeric classId). */
  scope?: 'all' | number;
  onScopeChange?: (scope: 'all' | number) => void;
  onAvailableClassesChange?: (classes: Array<{ id: number; name: string; grade: number }>) => void;
  selectedClassId?: number | null;
  classSelectVersion?: number;
  classes?: SchoolClass[];
  onSelectClass?: (classId: number) => void;
  onNavigateToClass?: (classId: number) => void;
  currentUser?: User;
}

interface ColorSegment {
  key: string;
  label: string;
  count: number;
  pct: number;
  colorClass: string;
}

const computeSegments = (
  green: number,
  yellow: number,
  red: number,
  timeout: number,
  cooldown: number,
): ColorSegment[] => {
  const sum = green + yellow + red + timeout + cooldown;
  if (sum === 0) return [];
  const pct = (n: number) => Math.round((n / sum) * 100);

  return [
    { key: 'green', label: 'Grün', count: green, pct: pct(green), colorClass: 'bg-positive' },
    { key: 'yellow', label: 'Gelb', count: yellow, pct: pct(yellow), colorClass: 'bg-amber-400' },
    { key: 'red', label: 'Rot', count: red, pct: pct(red), colorClass: 'bg-rose-500' },
    {
      key: 'timeout',
      label: 'Time-Out',
      count: timeout,
      pct: pct(timeout),
      colorClass: 'bg-orange-500',
    },
    {
      key: 'cooldown',
      label: 'Cool-Down',
      count: cooldown,
      pct: pct(cooldown),
      colorClass: 'bg-sky-400',
    },
  ].filter((s) => s.count > 0);
};

/* --------------------------------------------------------------------------
   KPI card: one factual tile. Surface material + semantic tone, a tabular
   count, and a mini meter for the share of all entries.
--------------------------------------------------------------------------- */
interface KpiDef {
  /** Visually emphasized tile (the positive/Grün KPI is the headline metric). */
  highlight?: boolean;
  key: string;
  /** Optional card type for opening the Incident Drill-Down Drawer. */
  cardType?: PupilHistoryEntryType;
  emoji: string;
  label: string;
  tag: string;
  chipTone: ChipTone;
  count: number;
  sub: string;
  colorClass: string;
  textClass: string;
  /** Optional custom rendering of the big number (e.g. a percentage). */
  format?: (count: number, total: number) => string;
}

const KpiCard: React.FC<{
  def: KpiDef;
  total: number;
  selected?: boolean;
  onSelect?: (cardType: PupilHistoryEntryType) => void;
}> = ({ def, total, selected = false, onSelect }) => {
  const sharePct = total > 0 ? Math.round((def.count / total) * 100) : 0;
  const displayValue = def.format ? def.format(def.count, total) : def.count;
  const cardType = def.cardType;
  const isInteractive = Boolean(cardType && onSelect);
  const ringClass = selected
    ? 'ring-2 ring-accent border-accent bg-accent/10 shadow-lg'
    : def.highlight
      ? 'ring-2 ring-positive/50 border-positive/40 shadow-lg'
      : '';
  const body = (
    <>
      <div className="flex items-center justify-between gap-1 flex-wrap mb-1">
        <span className={`text-sm font-bold ${def.textClass}`}>
          {def.emoji} {def.label}
        </span>
        <Chip tone={def.chipTone}>{def.tag}</Chip>
      </div>
      <div
        className={`${def.highlight ? 'text-3xl' : 'text-2xl'} font-black tabular ${def.textClass}`}
      >
        {displayValue}
      </div>
      <p className="text-2xs text-on-surface-muted mt-0.5">{def.sub}</p>
      <div className="mt-2 h-1.5" title={`${sharePct} % aller Einträge`}>
        {isInteractive ? (
          <Meter track decorative value={sharePct} className={def.colorClass} />
        ) : (
          <Meter
            track
            value={sharePct}
            className={def.colorClass}
            label={`${def.label} Anteil`}
            valueText={`${sharePct} % aller Einträge`}
          />
        )}
      </div>
    </>
  );

  if (cardType && onSelect) {
    return (
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${def.label}: ${displayValue} ${def.sub} – Vorfälle filtern`}
        onClick={() => onSelect(cardType)}
        className={`surface-1 rounded-2xl p-3 shadow-md w-full text-left transition focus-ring cursor-pointer hover:bg-surface-2/50 hover:border-accent/40 ${ringClass}`}
      >
        {body}
      </button>
    );
  }

  return <div className={`surface-1 rounded-2xl p-3 shadow-md ${ringClass}`}>{body}</div>;
};

/* --------------------------------------------------------------------------
   Mini bar chart (weekday / period distribution). Vertical Meters on a
   shared max scale; zero-count bars stay visible at minimum height.
--------------------------------------------------------------------------- */
interface BarItem {
  key: string | number;
  label: string;
  sub?: string;
  count: number;
  title?: string;
}

const MiniBars: React.FC<{
  items: BarItem[];
  colsClass: string;
  activeClass: string;
  selectedKey?: string | number | null;
  onSelect?: (item: BarItem) => void;
  ariaLabel?: string;
}> = ({ items, colsClass, activeClass, selectedKey = null, onSelect, ariaLabel }) => {
  const maxCount = Math.max(1, ...items.map((x) => x.count));
  return (
    <ul aria-label={ariaLabel} className={`grid ${colsClass} gap-2 pt-2 list-none m-0 p-0`}>
      {items.map((d) => {
        const barHeightPct = Math.round((d.count / maxCount) * 100);
        const isSelected = selectedKey !== null && selectedKey === d.key;
        return (
          <li key={d.key} className="flex flex-col items-center">
            <button
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect?.(d)}
              className={`w-full flex flex-col items-center rounded-xl p-1 transition focus-ring cursor-pointer ${
                isSelected ? 'bg-accent/10 ring-2 ring-accent' : 'hover:bg-surface-2/50'
              }`}
              title={d.title}
            >
              <div
                className={`w-full h-24 bg-surface-0/60 rounded-xl p-1 flex items-end justify-center border transition ${
                  isSelected ? 'border-accent' : 'border-hairline'
                }`}
              >
                <Meter
                  vertical
                  decorative
                  value={Math.max(8, barHeightPct)}
                  className={`w-full rounded-lg transition-all duration-500 ${
                    d.count > 0 ? `${activeClass} shadow-sm` : 'bg-surface-2'
                  }`}
                />
              </div>
              <span
                className={`text-sm font-bold mt-2 ${isSelected ? 'text-accent' : 'text-on-surface-variant'}`}
              >
                {d.label}
              </span>
              {d.sub && (
                <span className="text-2xs text-on-surface-muted break-words text-center max-w-full">
                  {d.sub}
                </span>
              )}
              <span
                className={`text-2xs font-bold tabular mt-0.5 ${
                  d.count > 0 ? 'text-on-surface' : 'text-on-surface-muted'
                }`}
              >
                {d.count}
                <span className="sr-only"> {d.count === 1 ? 'Vorfall' : 'Vorfälle'}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

/* --------------------------------------------------------------------------
   Weekday × period heatmap. matrix[day][period], intensity 0..1 of the max
   cell, delivered as the --heat custom property (lint-legal inline style).
--------------------------------------------------------------------------- */
const HEAT_DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];

const DayPeriodHeatmap: React.FC<{
  matrix: number[][];
  selectedCell?: { day: number; period: number } | null;
  onSelectCell?: (day: number, period: number) => void;
}> = ({ matrix, selectedCell = null, onSelectCell }) => {
  const periods = [0, 1, 2, 3, 4, 5];
  const flat = matrix.flat();
  const max = Math.max(1, ...flat);
  const rowSums = matrix.map((r) => r.reduce((a, b) => a + b, 0));
  const colSums = periods.map((p) => matrix.reduce((a, r) => a + (r[p] ?? 0), 0));
  const total = rowSums.reduce((a, b) => a + b, 0);

  if (total === 0) {
    return (
      <p className="text-sm text-on-surface-muted pt-2">Keine Vorfälle im gewählten Zeitraum.</p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 table-fixed">
        <caption className="sr-only">Vorfälle im Wochen- und Stundenraster</caption>
        <thead>
          <tr>
            <th scope="col" className="w-8 text-left text-2xs font-bold text-on-surface-muted">
              <span className="sr-only">Wochentag</span>
            </th>
            {periods.map((p) => (
              <th
                key={p}
                scope="col"
                className="text-center text-2xs font-bold text-on-surface-muted"
                title={`${p + 1}. Stunde`}
              >
                {p + 1}.<span className="sr-only"> Stunde</span>
              </th>
            ))}
            <th
              scope="col"
              className="w-11 text-center text-2xs font-bold text-on-surface-muted"
              title="Summe"
            >
              <span aria-hidden="true">Σ</span>
              <span className="sr-only">Summe</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, d) => (
            <tr key={HEAT_DAYS[d] ?? `day-${d}`}>
              <th scope="row" className="text-left text-2xs font-bold text-on-surface-muted">
                {HEAT_DAYS[d]}
              </th>
              {periods.map((p) => {
                const count = row[p] ?? 0;
                const intensity = count / max;
                const dayNum = d + 1;
                const periodNum = p + 1;
                const isSelected =
                  selectedCell !== null &&
                  selectedCell.day === dayNum &&
                  selectedCell.period === periodNum;
                return (
                  <td key={p} className="p-0">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onSelectCell?.(dayNum, periodNum)}
                      className={`heat-cell w-full focus-ring cursor-pointer ${
                        isSelected ? 'ring-2 ring-accent border-accent shadow-sm' : ''
                      }`}
                      style={{ '--heat': intensity.toFixed(3) } as React.CSSProperties}
                      data-hot={intensity > 0.55 ? '' : undefined}
                      title={`${HEAT_DAYS[d]}, ${periodNum}. Stunde: ${count} Vorfall${count === 1 ? '' : 'e'}`}
                    >
                      {count > 0 ? (
                        <>
                          {count}
                          <span className="sr-only"> {count === 1 ? 'Vorfall' : 'Vorfälle'}</span>
                        </>
                      ) : (
                        <span className="sr-only">0 Vorfälle</span>
                      )}
                    </button>
                  </td>
                );
              })}
              <td className="text-center text-2xs font-black text-on-surface-variant tabular">
                {rowSums[d]}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="text-left text-2xs font-bold text-on-surface-muted">
              <span aria-hidden="true">Σ</span>
              <span className="sr-only">Summe</span>
            </th>
            {periods.map((p) => (
              <td
                key={p}
                className="text-center text-2xs font-black text-on-surface-variant tabular"
              >
                {colSums[p] > 0 ? colSums[p] : <span className="sr-only">0</span>}
              </td>
            ))}
            <td className="text-center text-2xs font-black text-accent tabular">{total}</td>
          </tr>
        </tfoot>
      </table>

      <div className="flex items-center gap-2 mt-3 text-2xs text-on-surface-muted">
        <span>wenige</span>
        <div
          className="heat-legend h-2 flex-1 rounded-full border border-hairline"
          aria-hidden="true"
        />
        <span>viele</span>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Hotspots: the class with the most incidents per pupil, and the top 3 pupils
   by incident count (yellow + red + timeout) — excludes green cards.
--------------------------------------------------------------------------- */
const HotspotsPanel: React.FC<{
  classBreakdown: ClassBreakdownItem[];
  pupilCardStats: PupilCardStat[];
  selectedClassId?: string;
  onSelectClass?: (classId: number) => void;
  onNavigateToClass?: (classId: number) => void;
  onSelectPupil?: (pupilId: number) => void;
}> = ({
  classBreakdown,
  pupilCardStats,
  selectedClassId,
  onSelectClass,
  onNavigateToClass,
  onSelectPupil,
}) => {
  const withRatio = classBreakdown
    .map((cb) => ({ cb, ratio: cb.pupilCount > 0 ? cb.totalIncidents / cb.pupilCount : 0 }))
    .filter((x) => x.cb.totalIncidents > 0)
    .sort((a, b) => b.ratio - a.ratio);
  const hotspot = withRatio[0] ?? null;

  const topPupils = pupilCardStats
    .map((p) => ({ p, incidents: p.yellow + p.red + p.timeout }))
    .filter((x) => x.incidents > 0)
    .sort((a, b) => b.incidents - a.incidents)
    .slice(0, 3);

  if (!hotspot && topPupils.length === 0) return null;

  const hotspotActive = hotspot !== null && selectedClassId === String(hotspot.cb.classId);

  return (
    <div className="surface-1 rounded-2xl p-4 shadow-lg">
      <div className="flex items-center gap-2 mb-3">
        <Flame className="w-4 h-4 text-critical" />
        <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">Hotspots</h2>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <p className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1.5">
            Klasse mit den meisten Vorfällen pro Schüler
          </p>
          {hotspot ? (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                aria-current={hotspotActive ? 'true' : undefined}
                onClick={() => onSelectClass?.(hotspot.cb.classId)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left transition focus-ring cursor-pointer ${
                  hotspotActive
                    ? 'bg-accent/15 border-accent ring-1 ring-accent'
                    : 'bg-accent/5 border-accent/40 hover:bg-accent/10'
                }`}
              >
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-hairline text-sm text-accent font-bold">
                    {hotspot.cb.className}
                  </span>
                  <span className="text-sm text-on-surface-variant">
                    {hotspot.cb.totalIncidents}{' '}
                    {hotspot.cb.totalIncidents === 1 ? 'Vorfall' : 'Vorfälle'} bei{' '}
                    {hotspot.cb.pupilCount} Schülern
                  </span>
                  <Chip tone="rose">Ø {hotspot.ratio.toFixed(1)}/Schüler</Chip>
                </div>
                <ChevronRight className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
              </button>
              {onNavigateToClass && (
                <div className="print:hidden">
                  <button
                    type="button"
                    onClick={() => onNavigateToClass(hotspot.cb.classId)}
                    className="inline-flex items-center gap-1 min-h-6 text-2xs font-bold text-accent hover:underline focus-ring rounded-lg px-1.5 py-0.5 cursor-pointer"
                  >
                    <span>Klasse {hotspot.cb.className} im Schulalltag öffnen</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-on-surface-muted">Keine Vorfälle vorhanden.</p>
          )}
        </div>
        <div>
          <p className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1.5">
            Schüler mit den meisten Vorfällen
          </p>
          {topPupils.length > 0 ? (
            <ul className="space-y-1">
              {topPupils.map(({ p, incidents }, i) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onSelectPupil?.(p.id)}
                    className="w-full flex items-center gap-2 text-sm px-2 py-1.5 rounded-xl hover:bg-surface-2/60 transition text-left focus-ring cursor-pointer"
                  >
                    <span className="w-5 text-2xs font-black text-on-surface-muted tabular">
                      {i + 1}.
                    </span>
                    <span className="font-bold text-on-surface truncate">{p.fullName}</span>
                    <span className="text-2xs text-on-surface-muted">{p.className}</span>
                    <span className="ml-auto flex items-center gap-1 shrink-0">
                      <Chip tone={p.red > 0 || p.timeout > 0 ? 'rose' : 'amber'}>
                        {incidents} {incidents === 1 ? 'Vorfall' : 'Vorfälle'}
                      </Chip>
                      <ChevronRight
                        className="w-3.5 h-3.5 text-on-surface-muted print:hidden"
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-on-surface-muted">Keine Vorfälle vorhanden.</p>
          )}
        </div>
      </div>
    </div>
  );
};

const TAG_TONE_MAP: Record<BehaviorTagTargetType, { chip: ChipTone; bar: string }> = {
  green: { chip: 'green', bar: 'bg-positive' },
  yellow: { chip: 'amber', bar: 'bg-amber-400' },
  red: { chip: 'rose', bar: 'bg-rose-500' },
  timeout: { chip: 'orange', bar: 'bg-orange-500' },
  cooldown: { chip: 'sky', bar: 'bg-sky-400' },
  stage_action: { chip: 'amber', bar: 'bg-amber-400' },
};

const TagBreakdownPanel: React.FC<{
  items: TagBreakdownItem[];
  selectedTagId?: string | null;
  onSelectTag?: (item: TagBreakdownItem) => void;
}> = ({ items, selectedTagId = null, onSelectTag }) => {
  if (items.length === 0) return null;
  const maxCount = Math.max(1, ...items.map((item) => item.count));

  return (
    <div className="surface-1 rounded-2xl p-4 shadow-lg">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Tag className="w-4 h-4 text-accent" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
            Häufigste Verhaltenstags
          </h2>
        </div>
        <span className="text-2xs text-on-surface-muted">
          {items.reduce((sum, item) => sum + item.count, 0)} getaggte Einträge
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.slice(0, 12).map((item) => {
          const tone = TAG_TONE_MAP[item.targetType] ?? {
            chip: 'amber' as ChipTone,
            bar: 'bg-amber-400',
          };
          const pct = Math.max(8, Math.round((item.count / maxCount) * 100));
          const isSelected = selectedTagId === item.tagId;
          return (
            <button
              key={item.tagId}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectTag?.(item)}
              className={`w-full text-left rounded-xl border px-3 py-2.5 space-y-1.5 transition focus-ring cursor-pointer ${
                isSelected
                  ? 'bg-accent/10 border-accent ring-2 ring-accent/60'
                  : 'bg-surface-0/60 border-hairline hover:bg-surface-2/50 hover:border-accent/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Chip tone={tone.chip}>{BEHAVIOR_TAG_TARGET_LABELS[item.targetType]}</Chip>
                  <span className="text-sm font-bold text-on-surface truncate">
                    {item.label}
                    {!item.isActive && (
                      <span className="ml-1 text-2xs font-normal text-on-surface-muted">
                        (archiviert)
                      </span>
                    )}
                  </span>
                </div>
                <span className="text-sm font-black text-on-surface tabular shrink-0">
                  {item.count}
                </span>
              </div>
              <div className="h-1.5">
                <Meter track decorative value={pct} className={tone.bar} />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

type PupilSortKey =
  | 'className'
  | 'fullName'
  | 'rank'
  | 'stage'
  | 'green'
  | 'yellow'
  | 'red'
  | 'timeout'
  | 'cooldown'
  | 'total'
  | 'trend14d';

type PeriodPreset = 'all' | 'week' | 'last30' | 'schoolYear' | 'custom';

const PERIOD_PRESETS: Array<{ key: PeriodPreset; label: string }> = [
  { key: 'all', label: 'Gesamt' },
  { key: 'week', label: 'Diese Woche' },
  { key: 'last30', label: 'Letzte 30 Tage' },
  { key: 'schoolYear', label: 'Schuljahr' },
  { key: 'custom', label: 'Benutzerdefiniert' },
];

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/**
 * Computes inclusive local YYYY-MM-DD bounds for the quick period presets.
 * Austrian school years start on September 1.
 */
function computePresetDateRange(
  preset: Exclude<PeriodPreset, 'custom'>,
  now = new Date(),
): { startDate: string | null; endDate: string | null } {
  if (preset === 'all') {
    return { startDate: null, endDate: null };
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endDate = formatIsoDate(today);

  if (preset === 'week') {
    const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon, ...
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - diffToMonday);
    return { startDate: formatIsoDate(monday), endDate };
  }

  if (preset === 'last30') {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
    return { startDate: formatIsoDate(start), endDate };
  }

  // schoolYear: Sept 1 of current school year through today
  const schoolYearStartYear = today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1;
  return { startDate: `${schoolYearStartYear}-09-01`, endDate };
}

const RANK_SORT_ORDER: Record<string, number> = {
  Lehrling: 1,
  Geselle: 2,
  Meister: 3,
};

interface DrilldownFilter {
  day?: number;
  period?: number;
  tagId?: string;
  tagLabel?: string;
  cardType?: PupilHistoryEntryType;
}

const VALID_CARD_TYPES = new Set<PupilHistoryEntryType>([
  'green',
  'yellow',
  'red',
  'timeout',
  'cooldown',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const INCIDENT_TYPE_META: Record<
  StatisticsIncidentItem['type'],
  { label: string; tone: ChipTone }
> = {
  green: { label: 'Grüne Karte', tone: 'green' },
  yellow: { label: 'Gelbe Karte', tone: 'amber' },
  red: { label: 'Rote Karte', tone: 'rose' },
  timeout: { label: 'Time-Out', tone: 'orange' },
  cooldown: { label: 'Cool-Down', tone: 'sky' },
  stage_action: { label: 'Maßnahme', tone: 'amber' },
};

const ACTION_STATUS_META: Record<string, { label: string; tone: ChipTone }> = {
  completed: { label: 'Erledigt', tone: 'green' },
  pending: { label: 'Offen', tone: 'amber' },
  acknowledged: { label: 'Bestätigt', tone: 'sky' },
};

const WEEKDAY_SHORT: Record<number, string> = {
  1: 'Mo',
  2: 'Di',
  3: 'Mi',
  4: 'Do',
  5: 'Fr',
};

function readInitialUrlState() {
  if (typeof window === 'undefined') {
    return {
      classId: null as string | null,
      startDate: '',
      endDate: '',
      drilldown: null as DrilldownFilter | null,
      hasStatsParams: false,
    };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawClass = params.get('class');
    const classId = rawClass && /^\d+$/.test(rawClass) ? rawClass : null;
    const rawStart = params.get('startDate');
    const startDate = rawStart && ISO_DATE_RE.test(rawStart) ? rawStart : '';
    const rawEnd = params.get('endDate');
    const endDate = rawEnd && ISO_DATE_RE.test(rawEnd) ? rawEnd : '';

    const rawDay = params.get('day');
    const dayNum = rawDay && /^[1-5]$/.test(rawDay) ? Number(rawDay) : undefined;
    const rawPeriod = params.get('period');
    const periodNum = rawPeriod && /^[1-6]$/.test(rawPeriod) ? Number(rawPeriod) : undefined;
    const rawTagId = params.get('tagId')?.trim() || undefined;
    const rawCardType = params.get('cardType')?.trim() as PupilHistoryEntryType | undefined;
    const cardType = rawCardType && VALID_CARD_TYPES.has(rawCardType) ? rawCardType : undefined;

    const drilldown: DrilldownFilter | null =
      dayNum !== undefined ||
      periodNum !== undefined ||
      rawTagId !== undefined ||
      cardType !== undefined
        ? {
            ...(dayNum !== undefined ? { day: dayNum } : {}),
            ...(periodNum !== undefined ? { period: periodNum } : {}),
            ...(rawTagId !== undefined ? { tagId: rawTagId } : {}),
            ...(cardType !== undefined ? { cardType } : {}),
          }
        : null;

    const hasStatsParams = Boolean(
      classId || startDate || endDate || drilldown || params.get('tab') === 'statistics',
    );
    return { classId, startDate, endDate, drilldown, hasStatsParams };
  } catch {
    return {
      classId: null,
      startDate: '',
      endDate: '',
      drilldown: null,
      hasStatsParams: false,
    };
  }
}

function formatIncidentTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = WEEKDAY_SHORT[d.getDay()];
  const datePart = d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' });
  const timePart = d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
  return day ? `${day}, ${datePart} · ${timePart}` : `${datePart} · ${timePart}`;
}

const INCIDENT_CSV_PAGE_LIMIT = 200;
const INCIDENT_CSV_MAX_ROWS = 2000;

function formatIncidentCsvTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const datePart = d.toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
  return `${datePart} ${timePart}`;
}

export const SchoolStatistics: React.FC<SchoolStatisticsProps> = ({
  initialClassId,
  scope,
  onScopeChange,
  onAvailableClassesChange,
  selectedClassId: externalSelectedClassId,
  classSelectVersion = 0,
  classes,
  onSelectClass,
  onNavigateToClass,
  currentUser,
}) => {
  const initialUrl = useMemo(() => readInitialUrlState(), []);
  const shouldSyncUrlRef = useRef(initialUrl.hasStatsParams);

  const [data, setData] = useState<StatData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadGenerationRef = useRef(0);
  const onAvailableClassesChangeRef = useRef(onAvailableClassesChange);
  onAvailableClassesChangeRef.current = onAvailableClassesChange;

  const isControlled = scope !== undefined;
  const [localScope, setLocalScope] = useState<'all' | number>(() => {
    if (initialClassId !== undefined) {
      return initialClassId != null ? initialClassId : 'all';
    }
    if (initialUrl.classId === 'all') return 'all';
    if (initialUrl.classId) {
      const parsed = Number(initialUrl.classId);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 'all';
  });
  const activeScope: 'all' | number = isControlled ? scope : localScope;
  const selectedClassId = activeScope === 'all' ? 'all' : String(activeScope);
  const lastClassSelectVersionRef = useRef(classSelectVersion);

  useEffect(() => {
    if (
      !isControlled &&
      classSelectVersion > lastClassSelectVersionRef.current &&
      externalSelectedClassId != null
    ) {
      withViewTransition(() => setLocalScope(externalSelectedClassId));
    }
    lastClassSelectVersionRef.current = classSelectVersion;
  }, [isControlled, classSelectVersion, externalSelectedClassId]);

  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>(() =>
    initialUrl.startDate || initialUrl.endDate ? 'custom' : 'all',
  );
  const [customStartDate, setCustomStartDate] = useState<string>(initialUrl.startDate);
  const [customEndDate, setCustomEndDate] = useState<string>(initialUrl.endDate);
  const [searchQuery, setSearchQuery] = useState('');
  const [pupilFilter, setPupilFilter] = useState<
    'all' | 'has_cards' | 'green' | 'yellow' | 'red' | 'timeout'
  >('all');
  const [modalTarget, setModalTarget] = useState<{
    pupilId: number;
    initialTab?: 'pyramid' | 'actions' | 'history';
    initialHistoryFilter?: PupilHistoryFilter;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Drill-down drawer state
  const [drilldown, setDrilldown] = useState<DrilldownFilter | null>(initialUrl.drilldown);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [debouncedDrawerQuery, setDebouncedDrawerQuery] = useState('');
  const [drawerItems, setDrawerItems] = useState<StatisticsIncidentItem[]>([]);
  const [drawerTotal, setDrawerTotal] = useState(0);
  const [drawerHasMore, setDrawerHasMore] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(Boolean(initialUrl.drilldown));
  const [drawerLoadingMore, setDrawerLoadingMore] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerExporting, setDrawerExporting] = useState(false);
  const [drawerExportNotice, setDrawerExportNotice] = useState<string | null>(null);
  const [drawerExportError, setDrawerExportError] = useState<string | null>(null);
  const drawerGenerationRef = useRef(0);
  const drawerExportGenerationRef = useRef(0);
  const drawerAbortControllerRef = useRef<AbortController | null>(null);

  // Default: pupils with the most positive feedback first — the positive is the
  // headline of this view, incidents are one click away via the column headers.
  const [sortKey, setSortKey] = useState<PupilSortKey>('green');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const resolvedRange = useMemo(() => {
    if (periodPreset === 'custom') {
      return {
        startDate: customStartDate || null,
        endDate: customEndDate || null,
      };
    }
    return computePresetDateRange(periodPreset);
  }, [periodPreset, customStartDate, customEndDate]);

  const rangeErrorId = useId();

  const customRangeError = useMemo(() => {
    if (
      periodPreset === 'custom' &&
      customStartDate &&
      customEndDate &&
      customStartDate > customEndDate
    ) {
      return 'Das Startdatum darf nicht nach dem Enddatum liegen.';
    }
    return null;
  }, [periodPreset, customStartDate, customEndDate]);

  const fetchData = async (
    cid: string,
    startDate: string | null = resolvedRange.startDate,
    endDate: string | null = resolvedRange.endDate,
  ) => {
    const generation = ++loadGenerationRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res =
        startDate || endDate
          ? await getStatistics(cid, { startDate, endDate })
          : await getStatistics(cid);
      if (generation !== loadGenerationRef.current) return;
      setData(res);
      if (Array.isArray(res.classes)) {
        onAvailableClassesChangeRef.current?.(res.classes);
      }
    } catch (e) {
      if (generation !== loadGenerationRef.current) return;
      console.error(e);
      setLoadError(
        e instanceof Error ? e.message : 'Die Schulstatistik konnte nicht geladen werden.',
      );
    } finally {
      if (generation === loadGenerationRef.current) setLoading(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: Refetch statistics only when class filter or date range changes.
  useEffect(() => {
    if (customRangeError) return;
    void fetchData(selectedClassId, resolvedRange.startDate, resolvedRange.endDate);
  }, [selectedClassId, resolvedRange.startDate, resolvedRange.endDate, customRangeError]);

  // Sync active filter & drill-down state with window.location.search via history.replaceState
  useEffect(() => {
    if (typeof window === 'undefined' || !shouldSyncUrlRef.current) return;
    try {
      const url = new URL(window.location.href);
      const setOrDelete = (key: string, val: string | null | undefined) => {
        if (val && val !== '') url.searchParams.set(key, val);
        else url.searchParams.delete(key);
      };
      setOrDelete('class', selectedClassId !== 'all' ? selectedClassId : null);
      setOrDelete('startDate', resolvedRange.startDate);
      setOrDelete('endDate', resolvedRange.endDate);
      setOrDelete('tagId', drilldown?.tagId ?? null);
      setOrDelete('day', drilldown?.day != null ? String(drilldown.day) : null);
      setOrDelete('period', drilldown?.period != null ? String(drilldown.period) : null);
      setOrDelete('cardType', drilldown?.cardType ?? null);
      const nextRelative = `${url.pathname}${url.search}${url.hash}`;
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextRelative !== currentRelative) {
        window.history.replaceState(window.history.state, '', nextRelative);
      }
    } catch {
      // Ignore history restrictions in sandboxed/test frames.
    }
  }, [selectedClassId, resolvedRange.startDate, resolvedRange.endDate, drilldown]);

  useEffect(() => {
    const trimmed = drawerQuery.trim();
    if (trimmed === debouncedDrawerQuery) return;
    const timer = setTimeout(() => {
      setDebouncedDrawerQuery(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [drawerQuery, debouncedDrawerQuery]);

  useEffect(() => {
    return () => {
      drawerAbortControllerRef.current?.abort();
    };
  }, []);

  const loadDrilldownIncidents = useCallback(
    async (filter: DrilldownFilter, offset = 0, append = false) => {
      drawerAbortControllerRef.current?.abort();
      const controller = new AbortController();
      drawerAbortControllerRef.current = controller;
      const generation = ++drawerGenerationRef.current;
      if (append) setDrawerLoadingMore(true);
      else setDrawerLoading(true);
      setDrawerError(null);
      try {
        const res = await getStatisticsIncidents({
          classId: selectedClassId,
          startDate: resolvedRange.startDate,
          endDate: resolvedRange.endDate,
          weekday: filter.day ?? null,
          period: filter.period ?? null,
          tagId: filter.tagId ?? null,
          cardType: filter.cardType ?? null,
          q: debouncedDrawerQuery || null,
          limit: 50,
          offset,
          signal: controller.signal,
        });
        if (controller.signal.aborted || generation !== drawerGenerationRef.current) return;
        setDrawerItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setDrawerTotal(res.total);
        setDrawerHasMore(res.hasMore);
      } catch (e) {
        if (controller.signal.aborted || generation !== drawerGenerationRef.current) return;
        setDrawerError(
          e instanceof Error ? e.message : 'Die Vorfälle konnten nicht geladen werden.',
        );
      } finally {
        if (generation === drawerGenerationRef.current) {
          if (drawerAbortControllerRef.current === controller) {
            drawerAbortControllerRef.current = null;
          }
          setDrawerLoading(false);
          setDrawerLoadingMore(false);
        }
      }
    },
    [selectedClassId, resolvedRange.startDate, resolvedRange.endDate, debouncedDrawerQuery],
  );

  const drawerExportScopeKey = `${selectedClassId}|${resolvedRange.startDate ?? ''}|${resolvedRange.endDate ?? ''}|${drilldown?.day ?? ''}|${drilldown?.period ?? ''}|${drilldown?.tagId ?? ''}|${drilldown?.cardType ?? ''}|${drawerQuery}`;

  useEffect(() => {
    void drawerExportScopeKey;
    drawerExportGenerationRef.current += 1;
    setDrawerExporting(false);
    setDrawerExportNotice(null);
    setDrawerExportError(null);
  }, [drawerExportScopeKey]);

  useEffect(() => {
    if (!drilldown || customRangeError) {
      drawerAbortControllerRef.current?.abort();
      drawerAbortControllerRef.current = null;
      return;
    }
    void loadDrilldownIncidents(drilldown, 0, false);
  }, [drilldown, customRangeError, loadDrilldownIncidents]);

  const updateDrilldown = (next: DrilldownFilter | null) => {
    shouldSyncUrlRef.current = true;
    setDrawerQuery('');
    setDrawerLoading(Boolean(next));
    setDebouncedDrawerQuery('');
    setDrilldown(next);
  };

  const handleToggleCardType = (cardType: PupilHistoryEntryType) => {
    if (
      drilldown?.cardType === cardType &&
      drilldown.day === undefined &&
      drilldown.period === undefined &&
      !drilldown.tagId
    ) {
      updateDrilldown(null);
    } else {
      updateDrilldown({ cardType });
    }
  };

  const handleToggleWeekday = (item: BarItem) => {
    const day = Number(item.key);
    if (!Number.isInteger(day)) return;
    if (
      drilldown?.day === day &&
      drilldown.period === undefined &&
      !drilldown.tagId &&
      !drilldown.cardType
    ) {
      updateDrilldown(null);
    } else {
      updateDrilldown({ day });
    }
  };

  const handleTogglePeriod = (item: BarItem) => {
    const period = Number(item.key);
    if (!Number.isInteger(period)) return;
    if (
      drilldown?.period === period &&
      drilldown.day === undefined &&
      !drilldown.tagId &&
      !drilldown.cardType
    ) {
      updateDrilldown(null);
    } else {
      updateDrilldown({ period });
    }
  };

  const handleToggleHeatmapCell = (day: number, period: number) => {
    if (
      drilldown?.day === day &&
      drilldown?.period === period &&
      !drilldown.tagId &&
      !drilldown.cardType
    ) {
      updateDrilldown(null);
    } else {
      updateDrilldown({ day, period });
    }
  };

  const handleToggleTag = (item: TagBreakdownItem) => {
    if (
      drilldown?.tagId === item.tagId &&
      drilldown.day === undefined &&
      drilldown.period === undefined &&
      !drilldown.cardType
    ) {
      updateDrilldown(null);
    } else {
      updateDrilldown({ tagId: item.tagId, tagLabel: item.label });
    }
  };

  /** Paginated CSV export of all incidents matching the active drill-down filter (capped at 2,000 rows). */
  const exportDrilldownCsv = async () => {
    if (!drilldown || drawerExporting || drawerLoading || drawerTotal === 0) return;
    const generation = ++drawerExportGenerationRef.current;
    setDrawerExporting(true);
    setDrawerExportError(null);
    setDrawerExportNotice(null);

    try {
      const collected: StatisticsIncidentItem[] = [];
      let offset = 0;
      let hasMore = true;
      let totalReported = drawerTotal;

      while (hasMore && collected.length < INCIDENT_CSV_MAX_ROWS) {
        const res = await getStatisticsIncidents({
          classId: selectedClassId,
          startDate: resolvedRange.startDate,
          endDate: resolvedRange.endDate,
          weekday: drilldown.day ?? null,
          period: drilldown.period ?? null,
          tagId: drilldown.tagId ?? null,
          cardType: drilldown.cardType ?? null,
          q: drawerQuery.trim() || null,
          limit: INCIDENT_CSV_PAGE_LIMIT,
          offset,
        });
        if (generation !== drawerExportGenerationRef.current) return;
        totalReported = res.total;
        if (res.items.length === 0) break;
        collected.push(...res.items);
        offset += res.items.length;
        hasMore = res.hasMore;
      }

      if (generation !== drawerExportGenerationRef.current) return;

      const truncated =
        totalReported > INCIDENT_CSV_MAX_ROWS ||
        collected.length > INCIDENT_CSV_MAX_ROWS ||
        (hasMore && collected.length >= INCIDENT_CSV_MAX_ROWS);
      const exportRows = collected.slice(0, INCIDENT_CSV_MAX_ROWS);

      if (exportRows.length === 0) {
        setDrawerExportNotice('Keine Vorfälle für den Export vorhanden.');
        return;
      }

      const header = [
        'Datum',
        'Typ',
        'Schüler',
        'Klasse',
        'Lehrkraft',
        'Tag',
        'Notiz',
        'Wochentag',
        'Stunde',
      ];
      const rows = exportRows.map((item) => [
        formatIncidentCsvTimestamp(item.timestamp),
        INCIDENT_TYPE_META[item.type]?.label ?? item.type,
        item.pupilName,
        item.className,
        item.teacherShort ?? '',
        item.tagLabel ?? '',
        item.note ?? '',
        item.weekday != null ? (WEEKDAY_SHORT[item.weekday] ?? String(item.weekday)) : '',
        item.period != null ? `${item.period}. Stunde` : '',
      ]);

      const csv = [header, ...rows].map((r) => r.map(escapeCsvCell).join(';')).join('\r\n');
      const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const filterParts: string[] = [];
      if (drilldown.cardType) filterParts.push(drilldown.cardType);
      if (drilldown.day != null) filterParts.push(`tag${drilldown.day}`);
      if (drilldown.period != null) filterParts.push(`std${drilldown.period}`);
      if (drilldown.tagId) filterParts.push(`tag-${drilldown.tagId}`);
      const filterSuffix = filterParts.length > 0 ? `_${filterParts.join('_')}` : '';
      const rangeSuffix =
        resolvedRange.startDate && resolvedRange.endDate
          ? `_${resolvedRange.startDate}_${resolvedRange.endDate}`
          : resolvedRange.startDate
            ? `_ab_${resolvedRange.startDate}`
            : resolvedRange.endDate
              ? `_bis_${resolvedRange.endDate}`
              : '';
      a.download = `schulstatistik_vorfaelle_${selectedClassId}${filterSuffix}${rangeSuffix}.csv`;
      a.click();
      URL.revokeObjectURL(url);

      if (truncated) {
        const capLabel = INCIDENT_CSV_MAX_ROWS.toLocaleString('de-AT');
        setDrawerExportNotice(
          totalReported > INCIDENT_CSV_MAX_ROWS
            ? `Export auf ${capLabel} von ${totalReported.toLocaleString('de-AT')} Vorfällen begrenzt.`
            : `Export auf ${capLabel} Vorfälle begrenzt.`,
        );
      }
    } catch (e) {
      if (generation !== drawerExportGenerationRef.current) return;
      setDrawerExportError(
        e instanceof Error ? e.message : 'Der CSV-Export konnte nicht erstellt werden.',
      );
    } finally {
      if (generation === drawerExportGenerationRef.current) {
        setDrawerExporting(false);
      }
    }
  };

  const handleCopyShareLink = async () => {
    shouldSyncUrlRef.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'statistics');
      if (selectedClassId !== 'all') url.searchParams.set('class', selectedClassId);
      else url.searchParams.delete('class');
      if (resolvedRange.startDate) url.searchParams.set('startDate', resolvedRange.startDate);
      else url.searchParams.delete('startDate');
      if (resolvedRange.endDate) url.searchParams.set('endDate', resolvedRange.endDate);
      else url.searchParams.delete('endDate');
      if (drilldown?.tagId) url.searchParams.set('tagId', drilldown.tagId);
      else url.searchParams.delete('tagId');
      if (drilldown?.day != null) url.searchParams.set('day', String(drilldown.day));
      else url.searchParams.delete('day');
      if (drilldown?.period != null) url.searchParams.set('period', String(drilldown.period));
      else url.searchParams.delete('period');
      if (drilldown?.cardType) url.searchParams.set('cardType', drilldown.cardType);
      else url.searchParams.delete('cardType');
      const nextRelative = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', nextRelative);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url.toString());
      }
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure/test contexts.
    }
  };

  const resolvedDrilldownTagLabel = useMemo(() => {
    if (!drilldown?.tagId) return null;
    if (drilldown.tagLabel) return drilldown.tagLabel;
    return data?.tagBreakdown?.find((t) => t.tagId === drilldown.tagId)?.label ?? drilldown.tagId;
  }, [drilldown, data?.tagBreakdown]);

  const drilldownTitle = useMemo(() => {
    if (!drilldown) return '';
    const parts: string[] = [];
    if (drilldown.day != null && drilldown.period != null) {
      parts.push(`${WEEKDAY_SHORT[drilldown.day] ?? drilldown.day} · ${drilldown.period}. Stunde`);
    } else if (drilldown.day != null) {
      parts.push(WEEKDAY_SHORT[drilldown.day] ?? `Tag ${drilldown.day}`);
    } else if (drilldown.period != null) {
      parts.push(`${drilldown.period}. Stunde`);
    }
    if (resolvedDrilldownTagLabel) {
      parts.push(resolvedDrilldownTagLabel);
    }
    if (drilldown.cardType) {
      parts.push(INCIDENT_TYPE_META[drilldown.cardType].label);
    }
    return parts.length > 0 ? `Vorfälle: ${parts.join(' · ')}` : 'Vorfälle';
  }, [drilldown, resolvedDrilldownTagLabel]);

  const handlePrint = () => {
    window.print();
  };

  /** Class switch cross-fades the whole stats region (view transition). */
  const selectClass = (cid: string) => {
    const nextScope: 'all' | number = cid === 'all' ? 'all' : Number(cid);
    if (nextScope !== 'all' && !Number.isFinite(nextScope)) return;
    shouldSyncUrlRef.current = true;
    withViewTransition(() => {
      if (!isControlled) {
        setLocalScope(nextScope);
      }
      onScopeChange?.(nextScope);
    });
    if (nextScope !== 'all') {
      if (!classes || classes.some((cls) => cls.id === nextScope)) {
        onSelectClass?.(nextScope);
      }
    }
  };

  const selectPeriodPreset = (preset: PeriodPreset) => {
    shouldSyncUrlRef.current = true;
    withViewTransition(() => {
      if (preset === 'custom' && !customStartDate && !customEndDate) {
        const fallback =
          resolvedRange.startDate && resolvedRange.endDate
            ? { startDate: resolvedRange.startDate, endDate: resolvedRange.endDate }
            : computePresetDateRange('last30');
        setCustomStartDate(fallback.startDate ?? '');
        setCustomEndDate(fallback.endDate ?? '');
      }
      setPeriodPreset(preset);
    });
  };

  const activePeriodLabel = useMemo(() => {
    const { startDate, endDate } = resolvedRange;
    if (startDate && endDate) {
      return `${formatDisplayDate(startDate)} – ${formatDisplayDate(endDate)}`;
    }
    if (startDate) return `ab ${formatDisplayDate(startDate)}`;
    if (endDate) return `bis ${formatDisplayDate(endDate)}`;
    return 'Gesamt';
  }, [resolvedRange]);

  const activeClassLabel = useMemo(() => {
    if (selectedClassId === 'all') return 'Alle Klassen (Schulweit)';
    const found = data?.classes.find((c) => String(c.id) === selectedClassId);
    return found ? `Klasse ${found.name}` : `Klasse ${selectedClassId}`;
  }, [selectedClassId, data?.classes]);

  const totals = data?.cardsSummary?.totals || {
    green: 0,
    yellow: 0,
    red: 0,
    cooldown: 0,
    timeout: 0,
    total: 0,
  };

  const globalSegments = useMemo(() => {
    return computeSegments(
      totals.green,
      totals.yellow,
      totals.red,
      totals.timeout,
      totals.cooldown,
    );
  }, [totals]);

  /** Last successful WebUntis sync badge ("Heute 11:42" / "09.11. 09:57"). */
  const syncBadge = useMemo(() => {
    const raw = data?.meta?.lastUntisSyncAt;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    const time = d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
    const date = d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' });
    const sameDay = d.toDateString() === new Date().toDateString();
    return { label: sameDay ? `Heute ${time}` : `${date} ${time}`, full: `${date} ${time}` };
  }, [data?.meta?.lastUntisSyncAt]);

  /** Positive-to-intervention ratio vs. the pedagogical 4:1 goal. */
  const interventions = totals.yellow + totals.red + totals.timeout + totals.cooldown;
  const ratio = interventions > 0 ? totals.green / interventions : null;
  const ratioText = ratio === null ? `${totals.green} : 0` : `${ratio.toFixed(1)} : 1`;
  const goalMet = totals.total > 0 && (interventions === 0 ? totals.green > 0 : ratio! >= 4);

  /** Peak cell of the weekday × period heatmap ("Schwerpunkt"). */
  const heatPeak = useMemo(() => {
    const m = data?.cardsSummary?.incidentsByDayPeriod;
    if (!m || m.length === 0) return null;
    const days = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
    let best = 0;
    let bd = 0;
    let bp = 0;
    m.forEach((row, d) => {
      row.forEach((v, p) => {
        if (v > best) {
          best = v;
          bd = d;
          bp = p;
        }
      });
    });
    if (best === 0) return null;
    return `${days[bd] ?? '?'} · ${bp + 1}. Std (${best})`;
  }, [data?.cardsSummary?.incidentsByDayPeriod]);

  /** Class breakdown grouped by grade (Jahrgang) for the comparison table. */
  const [collapsedGrades, setCollapsedGrades] = useState<Set<number>>(new Set());
  const gradeGroups = useMemo(() => {
    const groups = new Map<number, ClassBreakdownItem[]>();
    for (const cb of data?.classBreakdown ?? []) {
      const list = groups.get(cb.grade) ?? [];
      list.push(cb);
      groups.set(cb.grade, list);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([grade, items]) => {
        const agg = items.reduce<ClassBreakdownItem>(
          (a, c) => ({
            classId: -grade,
            className: `${grade}. Jg.`,
            grade,
            pupilCount: a.pupilCount + c.pupilCount,
            green: a.green + c.green,
            yellow: a.yellow + c.yellow,
            red: a.red + c.red,
            timeout: a.timeout + c.timeout,
            cooldown: a.cooldown + c.cooldown,
            totalCards: a.totalCards + c.totalCards,
            totalIncidents: a.totalIncidents + c.totalIncidents,
          }),
          {
            classId: -grade,
            className: `${grade}. Jg.`,
            grade,
            pupilCount: 0,
            green: 0,
            yellow: 0,
            red: 0,
            timeout: 0,
            cooldown: 0,
            totalCards: 0,
            totalIncidents: 0,
          },
        );
        return {
          grade,
          agg,
          items: [...items].sort((a, b) => a.className.localeCompare(b.className, 'de')),
        };
      });
  }, [data?.classBreakdown]);

  const toggleGrade = (g: number) =>
    setCollapsedGrades((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });

  /** Confirmed rank per pupil id (Rang column). */
  const rankByPupil = useMemo(() => {
    const m = new Map<number, string | null>();
    for (const p of data?.pupils ?? []) m.set(p.id, p.conferenceDecision?.rank ?? null);
    return m;
  }, [data?.pupils]);

  const filteredPupils = useMemo(() => {
    if (!data?.pupilCardStats) return [];
    return data.pupilCardStats.filter((p) => {
      const matchesSearch = p.fullName.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;

      if (pupilFilter === 'has_cards') return p.total > 0;
      if (pupilFilter === 'green') return p.green > 0;
      if (pupilFilter === 'yellow') return p.yellow > 0;
      if (pupilFilter === 'red') return p.red > 0;
      if (pupilFilter === 'timeout') return p.timeout > 0;
      return true;
    });
  }, [data?.pupilCardStats, searchQuery, pupilFilter]);

  const sortedPupils = useMemo(() => {
    const compareNullableNumber = (va: number | null, vb: number | null): number => {
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const cmp = va - vb;
      return sortDir === 'asc' ? cmp : -cmp;
    };

    const arr = [...filteredPupils];
    arr.sort((a, b) => {
      if (sortKey === 'rank') {
        const ra = rankByPupil.get(a.id);
        const rb = rankByPupil.get(b.id);
        return compareNullableNumber(
          ra ? (RANK_SORT_ORDER[ra] ?? null) : null,
          rb ? (RANK_SORT_ORDER[rb] ?? null) : null,
        );
      }
      if (sortKey === 'stage') {
        const sa = a.stage && a.stage.level < 0 ? Math.abs(a.stage.level) : null;
        const sb = b.stage && b.stage.level < 0 ? Math.abs(b.stage.level) : null;
        return compareNullableNumber(sa, sb);
      }
      if (sortKey === 'trend14d') {
        const ta = a.trend14d ? a.trend14d.delta : null;
        const tb = b.trend14d ? b.trend14d.delta : null;
        return compareNullableNumber(ta, tb);
      }
      const va = a[sortKey];
      const vb = b[sortKey];
      const cmp =
        typeof va === 'string'
          ? va.localeCompare(String(vb), 'de')
          : (va as number) - (vb as number);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [filteredPupils, sortKey, sortDir, rankByPupil]);

  const toggleSort = (key: PupilSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'fullName' || key === 'className' ? 'asc' : 'desc');
    }
  };

  /** CSV export of the currently filtered + sorted pupil table (German Excel dialect: ';'). */
  const exportCsv = () => {
    const header = [
      'Klasse',
      'Schüler',
      'Rang',
      'Stufe',
      'Grün',
      'Gelb',
      'Rot',
      'Time-Out',
      'Cool-Down',
      'Gesamt',
      'Trend 14T',
      'Maßnahme',
    ];
    const rows = sortedPupils.map((p) => [
      p.className,
      p.fullName,
      rankByPupil.get(p.id) ?? '',
      p.stage && p.stage.level < 0 ? p.stage.title : '',
      p.green,
      p.yellow,
      p.red,
      p.timeout,
      p.cooldown,
      p.total,
      p.trend14d ? p.trend14d.delta : '',
      p.lastAction ? p.lastAction.stageTitle : '',
    ]);
    const csv = [header, ...rows].map((r) => r.map(escapeCsvCell).join(';')).join('\r\n');
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const rangeSuffix =
      resolvedRange.startDate && resolvedRange.endDate
        ? `_${resolvedRange.startDate}_${resolvedRange.endDate}`
        : resolvedRange.startDate
          ? `_ab_${resolvedRange.startDate}`
          : resolvedRange.endDate
            ? `_bis_${resolvedRange.endDate}`
            : '';
    a.download = `schulstatistik_schueler_${selectedClassId}${rangeSuffix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpiDefs: KpiDef[] = [
    {
      key: 'green',
      cardType: 'green',
      emoji: '🟢',
      label: 'Grün',
      tag: 'Anerkennung',
      chipTone: 'green',
      count: totals.green,
      sub: 'Grüne Karten',
      colorClass: 'bg-positive',
      textClass: 'text-positive',
      highlight: true,
    },
    {
      key: 'yellow',
      cardType: 'yellow',
      emoji: '🟡',
      label: 'Gelb',
      tag: 'Verwarnung',
      chipTone: 'amber',
      count: totals.yellow,
      sub: 'Gelbe Karten',
      colorClass: 'bg-amber-400',
      textClass: 'text-caution',
    },
    {
      key: 'red',
      cardType: 'red',
      emoji: '🔴',
      label: 'Rot',
      tag: 'Disziplinar',
      chipTone: 'rose',
      count: totals.red,
      sub: 'Rote Karten',
      colorClass: 'bg-rose-500',
      textClass: 'text-critical',
    },
    {
      key: 'timeout',
      cardType: 'timeout',
      emoji: '⏱️',
      label: 'Time-Out',
      tag: 'Lernwerkstatt',
      chipTone: 'orange',
      count: totals.timeout,
      sub: 'Time-Out Vorfälle',
      colorClass: 'bg-orange-500',
      textClass: 'text-warning',
    },
    {
      key: 'cooldown',
      cardType: 'cooldown',
      emoji: '❄️',
      label: 'Cool-Down',
      tag: 'Auszeit',
      chipTone: 'sky',
      count: totals.cooldown,
      sub: 'Beruhigungsphasen',
      colorClass: 'bg-sky-400',
      textClass: 'text-info',
    },
    {
      key: 'positiveShare',
      emoji: '⭐',
      label: 'Positiv-Anteil',
      tag: 'Schwerpunkt',
      chipTone: 'green',
      count: totals.green,
      sub: 'Anteil grüner Karten an allen Einträgen',
      colorClass: 'bg-positive',
      textClass: 'text-positive',
      format: (c, total) => (total > 0 ? `${Math.round((c / total) * 100)}%` : '—'),
    },
  ];

  const legendItems: Array<{
    cardType: PupilHistoryEntryType;
    tone: ChipTone;
    dotClass: string;
    label: string;
    count: number;
  }> = [
    {
      cardType: 'green',
      tone: 'green',
      dotClass: 'bg-positive',
      label: 'Grün',
      count: totals.green,
    },
    {
      cardType: 'yellow',
      tone: 'amber',
      dotClass: 'bg-amber-400',
      label: 'Gelb',
      count: totals.yellow,
    },
    { cardType: 'red', tone: 'rose', dotClass: 'bg-rose-500', label: 'Rot', count: totals.red },
    {
      cardType: 'timeout',
      tone: 'orange',
      dotClass: 'bg-orange-500',
      label: 'Time-Out',
      count: totals.timeout,
    },
    {
      cardType: 'cooldown',
      tone: 'sky',
      dotClass: 'bg-sky-400',
      label: 'Cool-Down',
      count: totals.cooldown,
    },
  ];

  if (loadError && !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <EmptyState
          icon={<AlertTriangle className="h-6 w-6 text-critical" />}
          title="Statistik nicht verfügbar"
          description={loadError}
          action={
            <Button variant="secondary" onClick={() => void fetchData(selectedClassId)}>
              Erneut laden
            </Button>
          }
        />
      </div>
    );
  }

  if (loading && !data) {
    // Shape-matched skeleton: header, KPI strip, then the pupil table. The old spinner
    // pushed the whole dashboard down when the data arrived.
    return (
      // biome-ignore lint/a11y/useAriaPropsSupportedByRole: Loading skeleton container carries an accessible label alongside aria-busy.
      <div className="space-y-4" aria-busy="true" aria-label="Schulstatistik wird geladen">
        <div className="surface-1 rounded-2xl p-4 flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-2xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {['t0', 't1', 't2', 't3', 't4', 't5'].map((tile) => (
            <Skeleton key={tile} className="h-20 rounded-2xl" />
          ))}
        </div>
        <div className="surface-1 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-hairline">
            <Skeleton className="h-4 w-56" />
          </div>
          {['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'].map((row) => (
            <div
              key={row}
              className="flex items-center gap-3 px-4 py-3 border-b border-hairline last:border-b-0"
            >
              <Skeleton className="h-8 w-8 rounded-xl" />
              <Skeleton className="h-3.5 w-1/4" />
              <div className="ml-auto hidden sm:flex gap-1.5">
                <Skeleton className="h-7 w-10 rounded-lg" />
                <Skeleton className="h-7 w-10 rounded-lg" />
                <Skeleton className="h-7 w-10 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const weekdayItems: BarItem[] = (data?.cardsSummary?.incidentsByDayOfWeek ?? []).map((d) => ({
    key: d.day,
    label: d.dayName,
    count: d.count,
    title: `${d.dayName}: ${d.count} Vorfälle`,
  }));
  const periodItems: BarItem[] = (data?.cardsSummary?.incidentsByPeriod ?? []).map((p) => ({
    key: p.period,
    label: `${p.period}. Std`,
    sub: p.time.split(' - ')[0],
    count: p.count,
    title: `${p.label} (${p.time}): ${p.count} Vorfälle`,
  }));

  const pupilFilterDefs: Array<{ key: typeof pupilFilter; label: string }> = [
    { key: 'all', label: `Alle (${data?.pupilCardStats?.length ?? 0})` },
    {
      key: 'has_cards',
      label: `Mit Einträgen (${data?.pupilCardStats?.filter((p) => p.total > 0).length ?? 0})`,
    },
    { key: 'green', label: '🟢 Grün' },
    { key: 'yellow', label: '🟡 Gelb' },
    { key: 'red', label: '🔴 Rot' },
    { key: 'timeout', label: '⏱️ Time-Out' },
  ];

  return (
    <div className="space-y-4 print:m-0 print:p-0" aria-busy={loading}>
      {loading && data && (
        <div
          role="status"
          aria-label="Statistik wird aktualisiert"
          className="h-1 overflow-hidden rounded-full bg-surface-2 print:hidden"
        >
          <div className="h-full w-1/3 animate-loading-bar rounded-full bg-accent" />
        </div>
      )}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-critical/40 bg-critical/10 px-3 py-2 text-sm text-critical flex items-center justify-between gap-3"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void fetchData(selectedClassId)}
            className="underline underline-offset-2 font-bold shrink-0"
          >
            Erneut laden
          </button>
        </div>
      )}

      {/* Print-only header showing school, class scope, and active period */}
      <div className="hidden print:block border-b border-hairline pb-3 mb-4">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-on-surface">Schulstatistik — {SCHOOL_NAME}</h1>
            <p className="text-sm text-on-surface-variant">
              {activeClassLabel} · Zeitraum: {activePeriodLabel}
            </p>
          </div>
          <span className="text-2xs text-on-surface-muted tabular">
            Stand: {new Date().toLocaleDateString('de-AT')}
          </span>
        </div>
      </div>

      {/* Top Header with class & period filter */}
      <div className="surface-1 rounded-2xl p-4 shadow-lg print:hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-hairline">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-accent/10 border border-accent/20 text-accent flex items-center justify-center">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-2xs text-on-surface-muted mb-0.5">
                Schulverwaltung <span className="text-on-surface-muted">/</span> Analytik &amp;
                Evaluation <span className="text-on-surface-muted">/</span>{' '}
                <span className="text-accent font-bold">{SCHOOL_NAME}</span>
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-bold text-on-surface leading-tight">Schulstatistik</h1>
                {syncBadge && (
                  <Chip
                    tone="green"
                    title={`Letzter erfolgreicher WebUntis-Sync: ${syncBadge.full}`}
                  >
                    ✓ Untis Sync: {syncBadge.label}
                  </Chip>
                )}
              </div>
              <p className="text-2xs text-on-surface-muted">
                Fakten &amp; Kennzahlen zur Verteilung von Karten und Vorfällen
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleCopyShareLink()}
              title="Aktuelle Filteransicht als Link kopieren"
            >
              {copiedLink ? (
                <Check className="w-3.5 h-3.5 text-positive" />
              ) : (
                <Link2 className="w-3.5 h-3.5 text-accent" />
              )}
              <span>{copiedLink ? 'Kopiert!' : 'Link kopieren'}</span>
            </Button>
            <LiveRegion visuallyHidden>
              {copiedLink ? 'Link in die Zwischenablage kopiert.' : ''}
            </LiveRegion>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchData(selectedClassId)}
              title="Aktualisieren"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-accent ${loading ? 'animate-spin' : ''}`} />
              <span>Aktualisieren</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={handlePrint}>
              <Printer className="w-3.5 h-3.5 text-info" />
              <span>Drucken / PDF</span>
            </Button>
          </div>
        </div>

        {/* Period Filter Row: class selection lives in the sticky ClassNavBar above */}
        <div className="pt-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="overflow-x-auto no-scrollbar">
              {/* biome-ignore lint/a11y/useSemanticElements: Segmented period button bar uses role="group" on a div rather than fieldset. */}
              <div className="segmented w-max" role="group" aria-label="Zeitraumauswahl">
                {PERIOD_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    className="segmented-item pressable focus-ring"
                    aria-current={periodPreset === preset.key ? 'true' : undefined}
                    onClick={() => selectPeriodPreset(preset.key)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {periodPreset === 'custom' && (
                <>
                  <label className="inline-flex items-center gap-1.5 text-2xs text-on-surface-muted">
                    <Calendar
                      className="w-3.5 h-3.5 text-on-surface-muted shrink-0"
                      aria-hidden="true"
                    />
                    <span>Von:</span>
                    <input
                      type="date"
                      aria-label="Von"
                      value={customStartDate}
                      max={customEndDate || undefined}
                      onChange={(e) => {
                        shouldSyncUrlRef.current = true;
                        setCustomStartDate(e.target.value);
                      }}
                      aria-invalid={Boolean(customRangeError) || undefined}
                      aria-describedby={customRangeError ? rangeErrorId : undefined}
                      className="field focus-ring px-2 py-1 text-2xs tabular"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-2xs text-on-surface-muted">
                    <Calendar
                      className="w-3.5 h-3.5 text-on-surface-muted shrink-0"
                      aria-hidden="true"
                    />
                    <span>Bis:</span>
                    <input
                      type="date"
                      aria-label="Bis"
                      value={customEndDate}
                      min={customStartDate || undefined}
                      onChange={(e) => {
                        shouldSyncUrlRef.current = true;
                        setCustomEndDate(e.target.value);
                      }}
                      aria-invalid={Boolean(customRangeError) || undefined}
                      aria-describedby={customRangeError ? rangeErrorId : undefined}
                      className="field focus-ring px-2 py-1 text-2xs tabular"
                    />
                  </label>
                </>
              )}
              {(resolvedRange.startDate || resolvedRange.endDate) && !customRangeError && (
                <span className="text-2xs text-on-surface-muted tabular">
                  Zeitraum: {activePeriodLabel}
                </span>
              )}
            </div>
          </div>

          {customRangeError && (
            <p id={rangeErrorId} role="alert" className="text-2xs text-critical">
              {customRangeError}
            </p>
          )}
        </div>
      </div>

      {/* Everything below cross-fades on a class switch (vt-stats region). */}
      <div className={drilldown ? 'grid grid-cols-1 xl:grid-cols-12 gap-4 items-start' : undefined}>
        <div className={`vt-stats space-y-4 ${drilldown ? 'xl:col-span-8 min-w-0' : ''}`}>
          {/* KPI Cards: Pure Factual Numbers */}
          <div
            className={`grid grid-cols-2 sm:grid-cols-3 gap-3 ${
              drilldown ? '2xl:grid-cols-6' : 'lg:grid-cols-6'
            }`}
          >
            {kpiDefs.map((def) => (
              <KpiCard
                key={def.key}
                def={def}
                total={totals.total}
                selected={Boolean(def.cardType && drilldown?.cardType === def.cardType)}
                onSelect={def.cardType ? handleToggleCardType : undefined}
              />
            ))}
          </div>

          {/* Global distribution bar with legend chips */}
          <div className="surface-1 rounded-2xl p-4 shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
                  Gesamte Farb- &amp; Vorfallsverteilung
                </h2>
                <span className="text-2xs text-on-surface-muted">({totals.total} Einträge)</span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {legendItems.map((item) => {
                  const isSelected = drilldown?.cardType === item.cardType;
                  return (
                    <button
                      key={item.cardType}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleToggleCardType(item.cardType)}
                      className={`rounded-lg transition focus-ring cursor-pointer ${
                        isSelected ? 'ring-2 ring-accent' : 'hover:brightness-110'
                      }`}
                    >
                      <Chip
                        tone={item.tone}
                        icon={<span className={`w-2.5 h-2.5 rounded-full ${item.dotClass}`} />}
                      >
                        {item.label}: {item.count}
                      </Chip>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* The Colorful Stacked Bar */}
            <StackedBar
              segments={globalSegments}
              label="Gesamte Farb- und Vorfallsverteilung"
              emptyText="Keine Karten oder Vorfälle erfasst"
              showInlinePct
              className="h-7 rounded-xl shadow-inner"
              segmentClassName="rounded-lg transition-all duration-300 hover:brightness-110"
              emptyClassName="text-sm"
            />

            {/* Pädagogisches Ziel: mindestens 4:1 Positiv zu Intervention */}
            {totals.total > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                <span className="text-2xs text-on-surface-muted">
                  Positiv : Intervention = {ratioText} (Ziel: mindestens 4 : 1)
                </span>
                <Chip tone={goalMet ? 'green' : 'amber'}>
                  {goalMet ? 'Ziel erreicht' : 'Noch unter Ziel'}
                </Chip>
              </div>
            )}
          </div>

          {/* Hotspots: busiest class per pupil + top 3 pupils */}
          <HotspotsPanel
            classBreakdown={data?.classBreakdown ?? []}
            pupilCardStats={data?.pupilCardStats ?? []}
            selectedClassId={selectedClassId}
            onSelectClass={(cid) => selectClass(String(cid))}
            onNavigateToClass={onNavigateToClass}
            onSelectPupil={(pupilId) =>
              setModalTarget({
                pupilId,
                initialTab: 'history',
                initialHistoryFilter:
                  resolvedRange.startDate || resolvedRange.endDate
                    ? {
                        startDate: resolvedRange.startDate ?? undefined,
                        endDate: resolvedRange.endDate ?? undefined,
                      }
                    : undefined,
              })
            }
          />

          {/* School-wide behavior tag breakdown */}
          <TagBreakdownPanel
            items={data?.tagBreakdown ?? []}
            selectedTagId={drilldown?.tagId ?? null}
            onSelectTag={handleToggleTag}
          />

          {/* Class Overview Table with distribution bars; row click filters */}
          <div className="surface-1 rounded-2xl overflow-hidden shadow-lg">
            <div className="px-4 py-3 border-b border-hairline flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
                  Klassenübersicht (Karten &amp; Vorfälle)
                </h2>
              </div>
              <span className="text-2xs text-on-surface-muted hidden sm:inline">
                Jahrgang antippen zum Ein-/Ausklappen · Klasse antippen zum Filtern
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <caption className="sr-only">Klassenübersicht (Karten und Vorfälle)</caption>
                <thead>
                  <tr className="bg-surface-0/60 border-b border-hairline text-2xs font-bold text-on-surface-muted">
                    <th scope="col" className="py-2.5 px-3">
                      Klasse
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center">
                      Schüler
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center text-positive">
                      🟢 Grün
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center text-caution">
                      🟡 Gelb
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center text-critical">
                      🔴 Rot
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center text-warning">
                      ⏱️ Time-Out
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center text-info">
                      ❄️ Cool-Down
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-center font-bold">
                      Gesamt
                    </th>
                    <th
                      scope="col"
                      className="py-2.5 px-3 text-center"
                      title="Karten pro Schüler (Mittelwert)"
                    >
                      Ø/S
                    </th>
                    <th scope="col" className="py-2.5 px-3 w-48 text-center">
                      Farbverteilung
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/60">
                  {gradeGroups.length > 0 ? (
                    gradeGroups.map(({ grade, agg, items }) => {
                      const segments = computeSegments(
                        agg.green,
                        agg.yellow,
                        agg.red,
                        agg.timeout,
                        agg.cooldown,
                      );

                      const collapsed = collapsedGrades.has(grade);

                      return (
                        <React.Fragment key={grade}>
                          {/* Jahrgang summary row: click toggles the class rows */}
                          <tr
                            onClick={() => toggleGrade(grade)}
                            title={`${grade}. Jahrgang ein-/ausklappen`}
                            className="hover:bg-surface-2/40 cursor-pointer transition bg-surface-0/40"
                          >
                            <th
                              scope="row"
                              className="py-2 px-3 text-left font-bold text-on-surface"
                            >
                              <button
                                type="button"
                                aria-expanded={!collapsed}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleGrade(grade);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:text-on-surface transition focus-ring cursor-pointer"
                              >
                                <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-hairline text-2xs text-accent">
                                  {grade}. Jg.
                                </span>
                                <span className="text-on-surface-muted text-2xs">
                                  {items.length} Klassen · {agg.pupilCount} Sch.
                                </span>
                                {collapsed ? (
                                  <ChevronRight
                                    className="w-3.5 h-3.5 text-on-surface-muted"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <ChevronDown
                                    className="w-3.5 h-3.5 text-on-surface-muted"
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            </th>
                            <td className="py-2 px-3 text-center text-on-surface-muted">
                              {agg.pupilCount}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-positive">
                              {agg.green}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-caution">
                              {agg.yellow}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-critical">
                              {agg.red}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-warning">
                              {agg.timeout}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-info">
                              {agg.cooldown}
                            </td>
                            <td className="py-2 px-3 text-center font-black text-on-surface tabular">
                              {agg.totalCards}
                            </td>
                            <td className="py-2 px-3 text-center text-on-surface-muted tabular">
                              {agg.pupilCount > 0
                                ? (agg.totalCards / agg.pupilCount).toFixed(1)
                                : '—'}
                            </td>
                            <td className="py-2 px-3">
                              <StackedBar
                                segments={segments}
                                label={`${grade}. Jg.`}
                                className="h-4 rounded-lg"
                                segmentClassName="rounded-sm"
                              />
                            </td>
                          </tr>
                          {!collapsed &&
                            items.map((cb) => {
                              const segs = computeSegments(
                                cb.green,
                                cb.yellow,
                                cb.red,
                                cb.timeout,
                                cb.cooldown,
                              );
                              return (
                                <tr
                                  key={cb.classId}
                                  onClick={() => selectClass(String(cb.classId))}
                                  title={`Auf Klasse ${cb.className} filtern`}
                                  className="hover:bg-surface-2/40 cursor-pointer transition"
                                >
                                  <th
                                    scope="row"
                                    className="py-2 pl-8 pr-3 text-left font-bold text-on-surface"
                                  >
                                    <button
                                      type="button"
                                      aria-current={
                                        selectedClassId === String(cb.classId) ? 'true' : undefined
                                      }
                                      aria-label={`Auf Klasse ${cb.className} filtern`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        selectClass(String(cb.classId));
                                      }}
                                      className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:text-on-surface transition focus-ring cursor-pointer"
                                    >
                                      <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-hairline text-2xs text-accent">
                                        {cb.className}
                                      </span>
                                      <ChevronRight
                                        className="w-3.5 h-3.5 text-on-surface-muted"
                                        aria-hidden="true"
                                      />
                                    </button>
                                  </th>
                                  <td className="py-2 px-3 text-center text-on-surface-muted">
                                    {cb.pupilCount}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold text-positive">
                                    {cb.green}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold text-caution">
                                    {cb.yellow}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold text-critical">
                                    {cb.red}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold text-warning">
                                    {cb.timeout}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold text-info">
                                    {cb.cooldown}
                                  </td>
                                  <td className="py-2 px-3 text-center font-black text-on-surface tabular">
                                    {cb.totalCards}
                                  </td>
                                  <td className="py-2 px-3 text-center text-on-surface-muted tabular">
                                    {cb.pupilCount > 0
                                      ? (cb.totalCards / cb.pupilCount).toFixed(1)
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-3">
                                    <StackedBar
                                      segments={segs}
                                      label={`Klasse ${cb.className}`}
                                      className="h-4 rounded-lg"
                                      segmentClassName="rounded-sm"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-on-surface-muted">
                        Keine Klassen gefunden.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Temporal Incidents Analysis (Weekday & Period) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Weekday Distribution */}
            <div className="surface-1 rounded-2xl p-4 shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-accent" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
                    Vorfälle nach Wochentag
                  </h2>
                </div>
                <span className="text-2xs text-on-surface-muted">Montag – Freitag</span>
              </div>
              {weekdayItems.length > 0 ? (
                <MiniBars
                  items={weekdayItems}
                  colsClass="grid-cols-3 sm:grid-cols-5"
                  activeClass="bg-accent"
                  selectedKey={drilldown?.day ?? null}
                  onSelect={handleToggleWeekday}
                  ariaLabel="Vorfälle nach Wochentag"
                />
              ) : (
                <p className="text-sm text-on-surface-muted pt-2">Keine Daten.</p>
              )}
            </div>

            {/* Period Distribution */}
            <div className="surface-1 rounded-2xl p-4 shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-warning" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
                    Vorfälle nach Unterrichtsstunde
                  </h2>
                </div>
                <span className="text-2xs text-on-surface-muted">1. bis 6. Stunde</span>
              </div>
              {periodItems.length > 0 ? (
                <MiniBars
                  items={periodItems}
                  colsClass="grid-cols-3 sm:grid-cols-6"
                  activeClass="bg-orange-500"
                  selectedKey={drilldown?.period ?? null}
                  onSelect={handleTogglePeriod}
                  ariaLabel="Vorfälle nach Unterrichtsstunde"
                />
              ) : (
                <p className="text-sm text-on-surface-muted pt-2">Keine Daten.</p>
              )}
            </div>
          </div>

          {/* Weekday × period heatmap (server matrix) */}
          {data?.cardsSummary?.incidentsByDayPeriod && (
            <div className="surface-1 rounded-2xl p-4 shadow-lg">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-critical" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-on-surface">
                    Heatmap: Wochentag × Unterrichtsstunde
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-2xs text-on-surface-muted">
                    Gelbe/rote Karten &amp; Time-Outs
                  </span>
                  {heatPeak && <Chip tone="amber">Schwerpunkt: {heatPeak}</Chip>}
                </div>
              </div>
              <DayPeriodHeatmap
                matrix={data.cardsSummary.incidentsByDayPeriod}
                selectedCell={
                  drilldown?.day != null && drilldown?.period != null
                    ? { day: drilldown.day, period: drilldown.period }
                    : null
                }
                onSelectCell={handleToggleHeatmapCell}
              />
            </div>
          )}

          {/* Pupil-Level Overview (searchable, filterable, sortable table) */}
          <div className="surface-1 rounded-2xl overflow-hidden shadow-lg">
            <div className="p-3 border-b border-hairline flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <FormField
                label="Schüler nach Name suchen"
                visuallyHiddenLabel
                className="w-full sm:w-72"
              >
                {(fieldProps) => (
                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      {...fieldProps}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Schüler nach Name suchen..."
                      className="field focus-ring w-full pl-8 pr-3 py-1.5 text-sm"
                    />
                  </div>
                )}
              </FormField>

              <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto no-scrollbar">
                <div className="segmented w-max">
                  {pupilFilterDefs.map((f) => (
                    <button
                      type="button"
                      key={f.key}
                      className="segmented-item pressable focus-ring"
                      aria-pressed={pupilFilter === f.key}
                      onClick={() => setPupilFilter(f.key)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={exportCsv}
                  title="Gefilterte Schülerliste als CSV herunterladen"
                  className="shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-positive" />
                  <span>CSV</span>
                </Button>
              </div>
            </div>

            <LiveRegion visuallyHidden debounceMs={200} announceOnMount={false}>
              {formatCountStatus(sortedPupils.length, {
                singular: 'Schüler gefunden.',
                plural: 'Schüler gefunden.',
                zero: 'Keine Schüler gefunden.',
              })}
            </LiveRegion>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <caption className="sr-only">
                  Schülerübersicht (Karten, Vorfälle und Maßnahmen)
                </caption>
                <thead>
                  <tr className="bg-surface-0/60 border-b border-hairline text-2xs font-bold text-on-surface-muted">
                    <SortableHeader
                      label="Klasse"
                      sortLabel="Nach Klasse sortieren"
                      sortKey="className"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-left"
                    />
                    <SortableHeader
                      label="Schüler"
                      sortLabel="Nach Schüler sortieren"
                      sortKey="fullName"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-left"
                    />
                    <SortableHeader
                      label="Rang"
                      sortLabel="Nach Rang sortieren"
                      sortKey="rank"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center"
                      title="Bestätigter SMILE-Rang"
                    />
                    <SortableHeader
                      label="Mahnstufe"
                      sortLabel="Nach Mahnstufe sortieren"
                      sortKey="stage"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center"
                      title="Aktuelle Stufe aus Karten & Time-Outs"
                    />
                    <SortableHeader
                      label="🟢 Grün"
                      sortLabel="Nach Grün sortieren"
                      sortKey="green"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center text-positive"
                    />
                    <SortableHeader
                      label="🟡 Gelb"
                      sortLabel="Nach Gelb sortieren"
                      sortKey="yellow"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center text-caution"
                    />
                    <SortableHeader
                      label="🔴 Rot"
                      sortLabel="Nach Rot sortieren"
                      sortKey="red"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center text-critical"
                    />
                    <SortableHeader
                      label="⏱️ Time-Out"
                      sortLabel="Nach Time-Out sortieren"
                      sortKey="timeout"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center text-warning"
                    />
                    <SortableHeader
                      label="❄️ Cool-Down"
                      sortLabel="Nach Cool-Down sortieren"
                      sortKey="cooldown"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center text-info"
                    />
                    <SortableHeader
                      label="Gesamt"
                      sortLabel="Nach Gesamt sortieren"
                      sortKey="total"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center font-bold"
                    />
                    <SortableHeader
                      label="Trend 14T"
                      sortLabel="Nach Trend 14T sortieren"
                      sortKey="trend14d"
                      currentKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className="text-center"
                      title="Trend der letzten 14 Tage vs. die 14 davor (Negative Vorfälle: Gelb, Rot, Time-Out)"
                    />
                    <th
                      scope="col"
                      className="py-2.5 px-3 text-center w-44"
                      title="Zuletzt erfasste pädagogische Maßnahme"
                    >
                      Maßnahme
                    </th>
                    <th scope="col" className="py-2.5 px-3 w-40 text-center">
                      Farbverteilung
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-right">
                      Aktion
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/60">
                  {sortedPupils.length > 0 ? (
                    sortedPupils.map((p) => {
                      const segments = computeSegments(
                        p.green,
                        p.yellow,
                        p.red,
                        p.timeout,
                        p.cooldown,
                      );

                      return (
                        <tr key={p.id} className="hover:bg-surface-2/30 transition">
                          <td className="py-2 px-3">
                            <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-hairline text-2xs text-accent font-bold">
                              {p.className}
                            </span>
                          </td>
                          <th scope="row" className="py-2 px-3 text-left font-bold text-on-surface">
                            {p.fullName}
                          </th>
                          <td className="py-2 px-3 text-center">
                            {(() => {
                              const r = rankByPupil.get(p.id);
                              if (!r)
                                return <span className="text-on-surface-muted text-2xs">—</span>;
                              return (
                                <Chip
                                  tone={
                                    r === 'Meister' ? 'amber' : r === 'Geselle' ? 'sky' : 'rose'
                                  }
                                >
                                  {r}
                                </Chip>
                              );
                            })()}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {p.stage && p.stage.level < 0 ? (
                              <Chip
                                tone={p.stage.level <= -5 ? 'rose' : 'amber'}
                                title={`Stufe ${p.stage.level}: ${p.stage.title}`}
                              >
                                {p.stage.title}
                              </Chip>
                            ) : (
                              <span className="text-on-surface-muted text-2xs">—</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-positive tabular">
                            {p.green}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-caution tabular">
                            {p.yellow}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-critical tabular">
                            {p.red}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-warning tabular">
                            {p.timeout}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-info tabular">
                            {p.cooldown}
                          </td>
                          <td className="py-2 px-3 text-center font-black text-on-surface tabular">
                            {p.total}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {p.trend14d ? (
                              <InfoPopover
                                align="center"
                                label={`${p.trend14d.delta > 0 ? `+${p.trend14d.delta}` : p.trend14d.delta} – 14-Tage-Trend Details: Negative Vorfälle (Gelb, Rot, Time-Out) — Letzte 14 Tage: ${p.trend14d.curr} · davor: ${p.trend14d.prev}`}
                                triggerClassName={`inline-flex items-center gap-0.5 min-h-6 rounded-md px-1 py-0.5 text-2xs font-bold tabular ${
                                  p.trend14d.delta > 0
                                    ? 'text-critical'
                                    : p.trend14d.delta < 0
                                      ? 'text-positive'
                                      : 'text-on-surface-muted'
                                }`}
                                trigger={
                                  <>
                                    {p.trend14d.delta > 0 ? (
                                      <TrendingUp className="w-3 h-3" aria-hidden="true" />
                                    ) : p.trend14d.delta < 0 ? (
                                      <TrendingDown className="w-3 h-3" aria-hidden="true" />
                                    ) : (
                                      <Minus className="w-3 h-3" aria-hidden="true" />
                                    )}
                                    {p.trend14d.delta > 0
                                      ? `+${p.trend14d.delta}`
                                      : p.trend14d.delta}
                                  </>
                                }
                              >
                                {`Letzte 14 Tage: ${p.trend14d.curr} Einträge · davor: ${p.trend14d.prev}`}
                              </InfoPopover>
                            ) : (
                              <span className="text-on-surface-muted text-2xs">—</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center">
                            {p.lastAction ? (
                              <InfoPopover
                                align="center"
                                label={`${p.lastAction.stageTitle} – Details zur letzten Maßnahme`}
                                triggerClassName="rounded-md px-1 py-0.5 text-2xs text-on-surface-variant hover:text-on-surface"
                                trigger={p.lastAction.stageTitle}
                              >
                                {`${p.lastAction.stageTitle} (${p.lastAction.status}) — ${new Date(p.lastAction.date).toLocaleDateString('de-AT')}${p.lastAction.notes ? `: ${p.lastAction.notes}` : ''}`}
                              </InfoPopover>
                            ) : (
                              <span className="text-on-surface-muted text-2xs">—</span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <StackedBar
                              segments={segments}
                              label={p.fullName}
                              className="h-3.5 rounded-lg"
                              segmentClassName="rounded-sm"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            {currentUser && (
                              <IconButton
                                label="Profil & Historie anzeigen"
                                tooltip
                                size="sm"
                                onClick={() => setModalTarget({ pupilId: p.id })}
                                className="icon-button !min-h-8 !min-w-8 !p-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </IconButton>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={14} className="py-6 text-center text-on-surface-muted">
                        Keine Schüler gefunden.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right-hand Incident Drill-Down Drawer */}
        {drilldown && (
          <aside
            aria-label="Vorfallsdetails"
            className="xl:col-span-4 xl:sticky xl:top-32 surface-1 rounded-2xl border border-hairline shadow-xl flex flex-col max-h-[760px] overflow-hidden print:hidden"
          >
            <div className="p-4 border-b border-hairline flex flex-col gap-3 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-on-surface truncate">{drilldownTitle}</h2>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={drawerLoading || drawerExporting || drawerTotal === 0}
                    onClick={() => void exportDrilldownCsv()}
                    title="Gefilterte Vorfälle als CSV herunterladen"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{drawerExporting ? 'Exportiere...' : 'CSV exportieren'}</span>
                  </Button>
                  <IconButton
                    label="Schließen"
                    size="sm"
                    variant="secondary"
                    onClick={() => updateDrilldown(null)}
                  >
                    <X className="w-4 h-4" />
                  </IconButton>
                </div>
              </div>

              {drawerExportNotice && (
                <p
                  role="status"
                  className="rounded-xl border border-caution/40 bg-caution/10 px-3 py-1.5 text-2xs text-on-surface"
                >
                  {drawerExportNotice}
                </p>
              )}
              {drawerExportError && (
                <p
                  role="alert"
                  className="rounded-xl border border-critical/40 bg-critical/10 px-3 py-1.5 text-2xs text-critical"
                >
                  {drawerExportError}
                </p>
              )}

              {/* Active Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {drilldown.day != null && drilldown.period != null && (
                  <Chip tone="amber">
                    {WEEKDAY_SHORT[drilldown.day]} · {drilldown.period}. Std
                  </Chip>
                )}
                {drilldown.day != null && drilldown.period == null && (
                  <Chip tone="amber">{WEEKDAY_SHORT[drilldown.day]}</Chip>
                )}
                {drilldown.period != null && drilldown.day == null && (
                  <Chip tone="orange">{drilldown.period}. Std</Chip>
                )}
                {resolvedDrilldownTagLabel && <Chip tone="sky">{resolvedDrilldownTagLabel}</Chip>}
                {drilldown.cardType && (
                  <Chip tone={INCIDENT_TYPE_META[drilldown.cardType].tone}>
                    {INCIDENT_TYPE_META[drilldown.cardType].label}
                  </Chip>
                )}
                <Chip tone="neutral">{activePeriodLabel}</Chip>
                <Chip tone="neutral">
                  {drawerTotal} {drawerTotal === 1 ? 'Treffer' : 'Treffer'}
                </Chip>
              </div>

              {/* Compact Search Input */}
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Vorfälle durchsuchen"
                  value={drawerQuery}
                  onChange={(e) => setDrawerQuery(e.target.value)}
                  placeholder="Vorfälle durchsuchen..."
                  className="field focus-ring w-full pl-8 pr-3 py-1.5 text-sm"
                />
              </div>
            </div>

            {/* Scrollable Incident List */}
            <div className="p-3 flex flex-col gap-2.5 overflow-y-auto flex-1">
              <LiveRegion visuallyHidden debounceMs={200}>
                {drawerError
                  ? ''
                  : drawerLoading
                    ? 'Vorfälle werden geladen'
                    : formatCountStatus(drawerTotal, {
                        singular: 'Vorfall gefunden.',
                        plural: 'Vorfälle gefunden.',
                        zero: 'Keine passenden Vorfälle für diesen Filter gefunden.',
                      })}
              </LiveRegion>
              {drawerError && (
                <div
                  role="alert"
                  className="rounded-xl border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical flex items-center justify-between gap-2"
                >
                  <span>{drawerError}</span>
                  <button
                    type="button"
                    onClick={() => void loadDrilldownIncidents(drilldown, 0, false)}
                    className="underline font-bold shrink-0 focus-ring rounded cursor-pointer"
                  >
                    Erneut laden
                  </button>
                </div>
              )}

              {drawerLoading ? (
                // biome-ignore lint/a11y/useAriaPropsSupportedByRole: Loading skeleton container carries an accessible label alongside aria-busy.
                <div className="space-y-2.5" aria-busy="true" aria-label="Vorfälle werden geladen">
                  {['d0', 'd1', 'd2', 'd3'].map((key) => (
                    <Skeleton key={key} className="h-24 rounded-xl" />
                  ))}
                </div>
              ) : drawerItems.length === 0 ? (
                <p className="text-sm text-on-surface-muted text-center py-6">
                  Keine passenden Vorfälle für diesen Filter gefunden.
                </p>
              ) : (
                <>
                  {drawerItems.map((item) => {
                    const isAction = item.source === 'action' || item.type === 'stage_action';
                    const typeMeta = INCIDENT_TYPE_META[item.type] ?? {
                      label: item.type,
                      tone: 'neutral' as ChipTone,
                    };
                    const statusMeta =
                      isAction && item.status
                        ? (ACTION_STATUS_META[item.status] ?? {
                            label: item.status,
                            tone: 'neutral' as ChipTone,
                          })
                        : null;
                    return (
                      <article
                        key={`${item.source}-${item.id}`}
                        className="p-3 rounded-xl bg-surface-0/70 border border-hairline hover:bg-surface-2/40 transition flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Chip tone={typeMeta.tone}>{typeMeta.label}</Chip>
                            {statusMeta && <Chip tone={statusMeta.tone}>{statusMeta.label}</Chip>}
                          </div>
                          <div className="flex items-center gap-1.5 text-2xs text-on-surface-muted tabular">
                            {item.teacherShort && (
                              <span className="px-1.5 py-0.5 rounded bg-surface-2 text-on-surface font-bold">
                                {item.teacherShort}
                              </span>
                            )}
                            <span>{formatIncidentTimestamp(item.timestamp)}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-sm font-bold text-on-surface">
                            {item.pupilName} · {item.className}
                          </span>
                          {item.tagLabel && (
                            <span className="px-2 py-0.5 rounded-lg bg-surface-2 text-on-surface-variant text-2xs font-semibold">
                              {item.tagLabel}
                            </span>
                          )}
                        </div>

                        {isAction && item.stageTitle && (
                          <p className="text-xs font-semibold text-on-surface">{item.stageTitle}</p>
                        )}

                        {item.note && (
                          <p className="text-xs text-on-surface-variant leading-relaxed">
                            {item.note}
                          </p>
                        )}

                        {currentUser && (
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                setModalTarget(
                                  isAction
                                    ? {
                                        pupilId: item.pupilId,
                                        initialTab: 'actions',
                                      }
                                    : {
                                        pupilId: item.pupilId,
                                        initialTab: 'history',
                                        initialHistoryFilter: {
                                          types: [item.type as PupilHistoryEntryType],
                                          ...(item.tagId ? { tagId: item.tagId } : {}),
                                          ...(resolvedRange.startDate
                                            ? { startDate: resolvedRange.startDate }
                                            : {}),
                                          ...(resolvedRange.endDate
                                            ? { endDate: resolvedRange.endDate }
                                            : {}),
                                        },
                                      },
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 border border-hairline text-2xs font-bold text-on-surface hover:text-accent transition focus-ring cursor-pointer"
                            >
                              <span>{isAction ? 'Maßnahmen öffnen' : 'Historie öffnen'}</span>
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}

                  {drawerHasMore && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={drawerLoadingMore}
                      onClick={() =>
                        void loadDrilldownIncidents(drilldown, drawerItems.length, true)
                      }
                      className="w-full justify-center"
                    >
                      {drawerLoadingMore
                        ? 'Wird geladen...'
                        : `Mehr laden (${drawerItems.length} von ${drawerTotal})`}
                    </Button>
                  )}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Pupil Profile Modal */}
      {modalTarget && currentUser && (
        <PupilProfileModal
          pupilId={modalTarget.pupilId}
          currentUser={currentUser}
          initialTab={modalTarget.initialTab}
          initialHistoryFilter={modalTarget.initialHistoryFilter}
          onClose={() => setModalTarget(null)}
          onRefreshParent={() => void fetchData(selectedClassId)}
        />
      )}
    </div>
  );
};
