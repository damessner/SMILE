import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarX,
  CheckSquare,
  ChevronRight,
  Clock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Snowflake,
  User,
  Users,
  X,
} from 'lucide-react';
import type { BehaviorOverview, BehaviorOverviewPupil } from '../services/api';
import { useSchoolAbsences } from '../hooks/useClassAbsences';
import {
  Button,
  Checkbox,
  EmptyState,
  InfoPopover,
  LiveRegion,
  Skeleton,
  StatusIndicator,
} from './ui';
import { BulkCardActionBar } from './schulalltag/BulkCardActionBar';
import { useOptionalToast } from './Toast';

const MAX_BULK_SELECTION = 60;

export type AllClassesAction = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown';

interface AllClassesBehaviorPanelProps {
  data: BehaviorOverview | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onAction: (pupil: BehaviorOverviewPupil, action: AllClassesAction) => void;
  onBulkAction?: (pupils: BehaviorOverviewPupil[], cardType: 'green' | 'yellow') => void;
  onOpenProfile?: (pupilId: number) => void;
  onSelectClass?: (classId: number) => void;
  selectionResetKey?: number;
}

const ACTION_STYLES: Array<{
  action: AllClassesAction;
  label: string;
  title: string;
  className: string;
  icon: React.ReactNode;
}> = [
  {
    action: 'green',
    label: 'Grün',
    title: 'Grüne Karte vergeben (Lob)',
    className: 'bg-emerald-500/15 hover:bg-emerald-500/30 text-positive border-emerald-500/30',
    icon: <Plus className="w-3.5 h-3.5" aria-hidden="true" />,
  },
  {
    action: 'yellow',
    label: 'Gelb',
    title: 'Gelbe Karte vergeben (Mahnung)',
    className: 'bg-amber-500/15 hover:bg-amber-500/30 text-caution border-amber-500/30',
    icon: <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />,
  },
  {
    action: 'red',
    label: 'Rot',
    title: 'Rote Karte vergeben (sofortiger Rangverlust)',
    className: 'bg-rose-500/20 hover:bg-rose-500/35 text-critical border-rose-500/40',
    icon: <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />,
  },
  {
    action: 'timeout',
    label: 'Time-Out',
    title: 'Ins Time-Out (Lernwerkstatt) schicken',
    className:
      'bg-linear-to-r from-amber-500/25 to-rose-500/25 hover:from-amber-500/40 hover:to-rose-500/40 text-caution border-amber-500/40',
    icon: <Clock className="w-3.5 h-3.5 text-caution" aria-hidden="true" />,
  },
  {
    action: 'cooldown',
    label: 'Cool-Down',
    title: 'Cool-Down in die Lernwerkstatt (kein Rangverlust, Notiz möglich)',
    className: 'bg-sky-500/15 hover:bg-sky-500/30 text-info border-sky-500/40',
    icon: <Snowflake className="w-3.5 h-3.5 text-info" aria-hidden="true" />,
  },
];

function rankClass(rank: BehaviorOverviewPupil['rank']): string {
  if (rank === 'Meister') return 'border-amber-300 bg-amber-400 text-[#0f172a]';
  if (rank === 'Geselle') return 'border-blue-400 bg-blue-600 text-white';
  if (rank === 'Lehrling') return 'border-critical bg-(--btn-danger-bg) text-(--btn-danger-fg)';
  return 'border-dashed border-hairline-strong bg-surface-2 text-on-surface';
}

function stageClass(level: number): string {
  if (level > 0) return 'bg-emerald-500/15 text-positive border-emerald-500/30';
  if (level < 0) return 'bg-rose-500/15 text-critical border-rose-500/30';
  return 'bg-surface-2 text-on-surface-variant border-hairline-strong';
}

type SummaryCategoryFilter = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown';
type SummaryTileKey = 'pupils' | SummaryCategoryFilter;

interface SummaryTile {
  key: SummaryTileKey;
  label: string;
  value: number;
  hint?: string;
  tone: 'neutral' | 'green' | 'amber' | 'rose' | 'orange' | 'sky';
}

const TILE_TONE: Record<
  SummaryTile['tone'],
  {
    ring: string;
    hoverRing: string;
    activeRing: string;
    activeBadge: string;
    value: string;
    dot: string;
  }
> = {
  neutral: {
    ring: 'border-hairline-strong',
    hoverRing: 'hover:border-on-surface-muted/60',
    activeRing: 'border-hairline-strong bg-surface-1/70',
    activeBadge: '',
    value: 'text-on-surface',
    dot: 'bg-surface-highest',
  },
  green: {
    ring: 'border-emerald-500/30',
    hoverRing: 'hover:border-emerald-400/60',
    activeRing: 'border-emerald-400 ring-1 ring-emerald-400/50 bg-emerald-500/10',
    activeBadge: 'bg-emerald-500/20 text-positive border-emerald-400/40',
    value: 'text-positive',
    dot: 'bg-emerald-400',
  },
  amber: {
    ring: 'border-amber-500/30',
    hoverRing: 'hover:border-amber-400/60',
    activeRing: 'border-amber-400 ring-1 ring-amber-400/50 bg-amber-500/10',
    activeBadge: 'bg-amber-500/20 text-caution border-amber-400/40',
    value: 'text-caution',
    dot: 'bg-amber-400',
  },
  rose: {
    ring: 'border-rose-500/30',
    hoverRing: 'hover:border-rose-400/60',
    activeRing: 'border-rose-400 ring-1 ring-rose-400/50 bg-rose-500/10',
    activeBadge: 'bg-rose-500/20 text-critical border-rose-400/40',
    value: 'text-critical',
    dot: 'bg-rose-400',
  },
  orange: {
    ring: 'border-orange-500/30',
    hoverRing: 'hover:border-orange-400/60',
    activeRing: 'border-orange-400 ring-1 ring-orange-400/50 bg-orange-500/10',
    activeBadge: 'bg-orange-500/20 text-warning border-orange-400/40',
    value: 'text-warning',
    dot: 'bg-orange-400',
  },
  sky: {
    ring: 'border-sky-500/30',
    hoverRing: 'hover:border-sky-400/60',
    activeRing: 'border-sky-400 ring-1 ring-sky-400/50 bg-sky-500/10',
    activeBadge: 'bg-sky-500/20 text-info border-sky-400/40',
    value: 'text-info',
    dot: 'bg-sky-400',
  },
};

function matchesSummaryFilter(
  pupil: BehaviorOverviewPupil,
  filter: SummaryCategoryFilter | null,
): boolean {
  if (!filter) return true;
  if (filter === 'green') return pupil.counts.green > 0;
  if (filter === 'yellow') return pupil.counts.yellow > 0;
  if (filter === 'red') return pupil.counts.red > 0;
  if (filter === 'timeout') {
    return pupil.counts.timeout > 0 || pupil.activeIncident?.kind === 'timeout';
  }
  return pupil.counts.cooldown > 0 || pupil.activeIncident?.kind === 'cooldown';
}

/**
 * "Alle Klassen" — the school-wide behaviour surface.
 *
 * One row per active pupil with the status a teacher needs and the same five quick
 * actions the class view offers. The header is a compact status board rather than a
 * second toolbar: a teacher glancing over the school wants totals first, pupils second.
 */
const AllClassesBehaviorPanelComponent: React.FC<AllClassesBehaviorPanelProps> = ({
  data,
  loading,
  error,
  onRefresh,
  onAction,
  onBulkAction,
  onOpenProfile,
  onSelectClass,
  selectionResetKey = 0,
}) => {
  const toast = useOptionalToast();
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<SummaryCategoryFilter | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPupilIds, setSelectedPupilIds] = useState<Set<number>>(() => new Set());
  const [skippedAbsentIds, setSkippedAbsentIds] = useState<Set<number>>(() => new Set());
  const [selectionWarning, setSelectionWarning] = useState<string | null>(null);

  // School-wide WebUntis absences (parallel, non-blocking, fail-open).
  const { activeAbsenceByPupilId, refresh: refreshAbsences } = useSchoolAbsences(Boolean(data));

  // A refresh replaces the data object; use that as the timestamp of what is on screen.
  useEffect(() => {
    if (data) setUpdatedAt(new Date());
  }, [data]);

  // Clear selection when the parent completes a bulk submission.
  useEffect(() => {
    if (selectionResetKey > 0) {
      setSelectedPupilIds(new Set());
      setSkippedAbsentIds(new Set());
      setSelectionWarning(null);
      setMultiSelectMode(false);
    }
  }, [selectionResetKey]);

  // School-wide totals across all pupils; the search box only narrows the visible rows.
  const summary = useMemo<SummaryTile[]>(() => {
    const pupils = data?.pupils ?? [];
    const totals = { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0 };
    let activeTimeouts = 0;
    let activeCooldowns = 0;
    for (const pupil of pupils) {
      totals.green += pupil.counts.green;
      totals.yellow += pupil.counts.yellow;
      totals.red += pupil.counts.red;
      totals.timeout += pupil.counts.timeout;
      totals.cooldown += pupil.counts.cooldown;
      if (pupil.activeIncident?.kind === 'timeout') activeTimeouts += 1;
      if (pupil.activeIncident?.kind === 'cooldown') activeCooldowns += 1;
    }
    const classCount = new Set(pupils.map((pupil) => pupil.classId)).size;

    return [
      {
        key: 'pupils',
        label: 'Schüler*innen',
        value: pupils.length,
        hint: classCount === 1 ? '1 Klasse' : `${classCount} Klassen`,
        tone: 'neutral',
      },
      { key: 'green', label: 'Grüne Karten', value: totals.green, tone: 'green' },
      { key: 'yellow', label: 'Gelbe Karten', value: totals.yellow, tone: 'amber' },
      { key: 'red', label: 'Rote Karten', value: totals.red, tone: 'rose' },
      {
        key: 'timeout',
        label: 'Time-Outs',
        value: totals.timeout,
        hint: activeTimeouts > 0 ? `${activeTimeouts} aktiv` : undefined,
        tone: 'orange',
      },
      {
        key: 'cooldown',
        label: 'Cool-Downs',
        value: totals.cooldown,
        hint: activeCooldowns > 0 ? `${activeCooldowns} aktiv` : undefined,
        tone: 'sky',
      },
    ];
  }, [data]);

  const classCount = useMemo(() => {
    const ids = new Set<number>();
    for (const pupil of data?.pupils ?? []) {
      ids.add(pupil.classId);
    }
    return ids.size;
  }, [data]);

  const grouped = useMemo(() => {
    if (!data) return [];
    const normalized = query.trim().toLowerCase();
    const filtered = data.pupils.filter((pupil) => {
      if (!matchesSummaryFilter(pupil, activeFilter)) return false;
      if (normalized === '') return true;
      return (
        pupil.fullName.toLowerCase().includes(normalized) ||
        pupil.className.toLowerCase().includes(normalized) ||
        `klasse ${pupil.className}`.toLowerCase().includes(normalized)
      );
    });

    const byClass = new Map<
      number,
      { id: number; name: string; grade: number; pupils: BehaviorOverviewPupil[] }
    >();
    for (const pupil of filtered) {
      const entry = byClass.get(pupil.classId) ?? {
        id: pupil.classId,
        name: pupil.className,
        grade: pupil.grade,
        pupils: [],
      };
      entry.pupils.push(pupil);
      byClass.set(pupil.classId, entry);
    }
    return Array.from(byClass.values()).sort(
      (a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'de'),
    );
  }, [data, query, activeFilter]);

  const total = data?.pupils.length ?? 0;
  const visible = useMemo(
    () => grouped.reduce((sum, group) => sum + group.pupils.length, 0),
    [grouped],
  );
  const groupedWithRecordable = useMemo(
    () =>
      grouped.map((group) => ({
        ...group,
        recordableInGroup: group.pupils.filter((p) => p.canRecord),
      })),
    [grouped],
  );
  const statusText =
    loading && !data
      ? 'Lade Schülerstatus…'
      : `${visible} von ${total} Schüler*innen · ${classCount} ${classCount === 1 ? 'Klasse' : 'Klassen'}`;

  const selectedPupils = useMemo(() => {
    if (!data || selectedPupilIds.size === 0) return [];
    return data.pupils.filter((pupil) => pupil.canRecord && selectedPupilIds.has(pupil.id));
  }, [data, selectedPupilIds]);

  const selectedAbsentCount = useMemo(
    () => selectedPupils.filter((pupil) => activeAbsenceByPupilId.has(pupil.id)).length,
    [selectedPupils, activeAbsenceByPupilId],
  );

  const skippedAbsentPupils = useMemo(() => {
    if (!data || skippedAbsentIds.size === 0) return [];
    return data.pupils.filter(
      (pupil) =>
        pupil.canRecord &&
        skippedAbsentIds.has(pupil.id) &&
        activeAbsenceByPupilId.has(pupil.id) &&
        !selectedPupilIds.has(pupil.id),
    );
  }, [data, skippedAbsentIds, activeAbsenceByPupilId, selectedPupilIds]);

  const notifyWarning = (message: string) => {
    setSelectionWarning(message);
    toast?.info(message);
  };

  const clearSelection = () => {
    setSelectedPupilIds(new Set());
    setSkippedAbsentIds(new Set());
    setSelectionWarning(null);
  };

  const toggleMultiSelectMode = () => {
    if (multiSelectMode) {
      clearSelection();
      setMultiSelectMode(false);
    } else {
      setMultiSelectMode(true);
    }
  };

  const togglePupilSelection = (pupil: BehaviorOverviewPupil) => {
    if (!pupil.canRecord) return;
    if (selectedPupilIds.has(pupil.id)) {
      const next = new Set(selectedPupilIds);
      next.delete(pupil.id);
      setSelectedPupilIds(next);
      if (next.size < MAX_BULK_SELECTION) {
        setSelectionWarning(null);
      }
      return;
    }

    if (selectedPupilIds.size >= MAX_BULK_SELECTION) {
      notifyWarning(`Maximal ${MAX_BULK_SELECTION} Schüler*innen pro Sammelvergabe möglich.`);
      return;
    }

    const next = new Set(selectedPupilIds);
    next.add(pupil.id);
    setSelectedPupilIds(next);
    if (skippedAbsentIds.has(pupil.id)) {
      const nextSkipped = new Set(skippedAbsentIds);
      nextSkipped.delete(pupil.id);
      setSkippedAbsentIds(nextSkipped);
    }
  };

  const selectGroupPupils = (pupilsToAdd: BehaviorOverviewPupil[]) => {
    const recordable = pupilsToAdd.filter((pupil) => pupil.canRecord);
    if (recordable.length === 0) return;
    const presentCandidates = recordable.filter((pupil) => !activeAbsenceByPupilId.has(pupil.id));
    const absentCandidates = recordable.filter((pupil) => activeAbsenceByPupilId.has(pupil.id));

    setMultiSelectMode(true);

    const nextSkipped = new Set(skippedAbsentIds);
    for (const absentPupil of absentCandidates) {
      if (!selectedPupilIds.has(absentPupil.id)) {
        nextSkipped.add(absentPupil.id);
      }
    }
    setSkippedAbsentIds(nextSkipped);

    if (presentCandidates.length === 0) {
      notifyWarning('Alle angezeigten Schüler*innen sind aktuell abwesend.');
      return;
    }

    const next = new Set(selectedPupilIds);
    let truncated = false;
    for (const pupil of presentCandidates) {
      if (next.has(pupil.id)) continue;
      if (next.size >= MAX_BULK_SELECTION) {
        truncated = true;
        break;
      }
      next.add(pupil.id);
    }

    setSelectedPupilIds(next);
    if (truncated) {
      notifyWarning(
        `Maximal ${MAX_BULK_SELECTION} Schüler*innen pro Sammelvergabe möglich. Die Auswahl wurde auf ${MAX_BULK_SELECTION} begrenzt.`,
      );
    } else {
      setSelectionWarning(null);
    }
  };

  const handleIncludeAbsent = () => {
    if (skippedAbsentPupils.length === 0) return;
    const next = new Set(selectedPupilIds);
    const nextSkipped = new Set(skippedAbsentIds);
    let reachedLimit = false;

    for (const absentPupil of skippedAbsentPupils) {
      if (next.size >= MAX_BULK_SELECTION) {
        reachedLimit = true;
        break;
      }
      next.add(absentPupil.id);
      nextSkipped.delete(absentPupil.id);
    }

    setSelectedPupilIds(next);
    setSkippedAbsentIds(nextSkipped);
    if (reachedLimit) {
      notifyWarning(`Maximal ${MAX_BULK_SELECTION} Schüler*innen pro Sammelvergabe möglich.`);
    }
  };

  const handleSummaryTileClick = (tileKey: SummaryTileKey) => {
    if (tileKey === 'pupils') {
      setActiveFilter(null);
      return;
    }
    setActiveFilter((prev) => (prev === tileKey ? null : tileKey));
  };

  const handleRefreshAll = () => {
    onRefresh();
    void refreshAbsences();
  };

  const visibleRecordablePupils = useMemo(
    () => grouped.flatMap((group) => group.pupils).filter((pupil) => pupil.canRecord),
    [grouped],
  );

  return (
    <div className={`space-y-3 ${selectedPupils.length > 0 ? 'pb-36 md:pb-24' : ''}`}>
      {/* Status board: compact summary status + search & bulk controls (class switching lives in ClassNavBar). */}
      <section className="surface-1 rounded-2xl overflow-hidden shadow-lg">
        <div className="flex flex-col gap-3 p-4 border-b border-hairline">
          <h1 className="sr-only">Schülerstatus der Klassen</h1>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-info shrink-0" aria-hidden="true" />
              <p className="text-2xs text-on-surface-muted truncate">
                {statusText}
                {updatedAt && !loading && (
                  <span className="text-on-surface-muted">
                    {' '}
                    · Stand{' '}
                    {updatedAt.toLocaleTimeString('de-AT', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    Uhr
                  </span>
                )}
              </p>
              <LiveRegion visuallyHidden debounceMs={200}>
                {statusText}
              </LiveRegion>
            </div>

            <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 w-full lg:w-auto shrink-0">
              <div className="relative w-full sm:w-64">
                <Search
                  className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Schüler oder Klasse suchen…"
                  aria-label="Schüler suchen"
                  className="field w-full min-h-[44px] pl-9 pr-3 rounded-xl text-sm focus:border-sky-400"
                />
              </div>
              {onBulkAction && (
                <>
                  <button
                    type="button"
                    aria-pressed={multiSelectMode}
                    onClick={toggleMultiSelectMode}
                    className={`pressable focus-ring min-h-[44px] px-3 rounded-xl border text-sm font-bold transition inline-flex items-center gap-1.5 shrink-0 ${
                      multiSelectMode
                        ? 'bg-amber-500/15 border-amber-500 text-caution'
                        : 'bg-surface-2/80 border-hairline-strong text-on-surface hover:bg-surface-3'
                    }`}
                  >
                    <CheckSquare className="w-4 h-4" aria-hidden="true" />
                    <span>Mehrfachauswahl</span>
                  </button>
                  <button
                    type="button"
                    disabled={visibleRecordablePupils.length === 0}
                    onClick={() => selectGroupPupils(visibleRecordablePupils)}
                    className="pressable focus-ring min-h-[44px] px-3 rounded-xl bg-surface-2/80 hover:bg-surface-3 border border-hairline-strong text-on-surface text-sm font-bold transition shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Alle sichtbaren
                  </button>
                </>
              )}
              <Button
                variant="secondary"
                onClick={handleRefreshAll}
                disabled={loading}
                title="Status neu laden"
                className="shrink-0"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Aktualisieren</span>
              </Button>
            </div>
          </div>
        </div>

        <div
          className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 p-3"
          aria-live="polite"
        >
          {loading && !data
            ? ['s0', 's1', 's2', 's3', 's4', 's5'].map((key) => (
                <Skeleton key={key} className="h-[76px]" />
              ))
            : summary.map((tile) => {
                const tone = TILE_TONE[tile.tone];
                const isPressed =
                  tile.key === 'pupils' ? activeFilter === null : activeFilter === tile.key;
                const isActiveCategory = tile.key !== 'pupils' && activeFilter === tile.key;
                return (
                  <button
                    key={tile.key}
                    type="button"
                    aria-pressed={isPressed}
                    onClick={() => handleSummaryTileClick(tile.key)}
                    className={`pressable focus-ring text-left w-full min-h-[76px] rounded-xl border px-3 py-2.5 transition ${
                      isActiveCategory
                        ? tone.activeRing
                        : `bg-surface-1/50 ${tone.ring} ${tone.hoverRing}`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{tile.label}</span>
                    </div>
                    <div
                      className={`mt-0.5 text-2xl font-black tabular leading-none ${tone.value}`}
                    >
                      {tile.value}
                    </div>
                    <div className="mt-1 min-h-[16px] flex items-center justify-between gap-1 text-2xs font-semibold text-on-surface-muted">
                      <span className="truncate">{tile.hint ?? ''}</span>
                      {isActiveCategory && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full border text-2xs font-bold leading-none shrink-0 ${tone.activeBadge}`}
                        >
                          Filter aktiv
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
        </div>
      </section>

      {selectionWarning && (
        <div
          role="status"
          data-testid="bulk-selection-warning"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-caution flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{selectionWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setSelectionWarning(null)}
            aria-label="Hinweis schließen"
            className="pressable focus-ring min-h-[44px] min-w-[44px] -my-1 -mr-1 inline-flex items-center justify-center rounded-lg hover:bg-amber-500/15 transition shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-critical flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={handleRefreshAll}
            className="focus-ring underline underline-offset-2 font-bold shrink-0"
          >
            Erneut laden
          </button>
        </div>
      )}

      {loading && !data && (
        <div className="space-y-3" aria-hidden="true">
          {[0, 1].map((section) => (
            <div key={section} className="surface-1 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-hairline">
                <Skeleton className="h-4 w-40" />
              </div>
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="flex items-center gap-3 px-4 py-3 border-t border-hairline"
                >
                  <Skeleton className="h-8 w-8 rounded-xl" />
                  <Skeleton className="h-3.5 w-1/4" />
                  <div className="ml-auto hidden sm:flex gap-1.5">
                    <Skeleton className="h-10 w-14 rounded-xl" />
                    <Skeleton className="h-10 w-14 rounded-xl" />
                    <Skeleton className="h-10 w-14 rounded-xl" />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {!loading && grouped.length === 0 && (
        <EmptyState
          announce
          icon={<Users className="h-6 w-6" aria-hidden="true" />}
          title="Keine Schüler*innen gefunden."
          description={activeFilter ? 'Filter oder Suche anpassen.' : 'Suche anpassen.'}
        />
      )}

      {groupedWithRecordable.map((group) => {
        const { recordableInGroup } = group;
        return (
          <section key={group.id} className="surface-1 rounded-2xl shadow-lg overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 py-1.5 bg-surface-0/60 border-b border-hairline">
              {onSelectClass ? (
                <button
                  type="button"
                  onClick={() => onSelectClass(group.id)}
                  title={`Zu Klasse ${group.name} wechseln`}
                  className="group pressable focus-ring min-h-[44px] flex items-center gap-2 px-2.5 -ml-2.5 rounded-xl hover:bg-surface-2/80 transition-colors min-w-0"
                >
                  <span className="text-sm font-extrabold text-on-surface">
                    Klasse {group.name}
                  </span>
                  <span className="text-2xs font-bold text-on-surface-muted">
                    {group.pupils.length}{' '}
                    {group.pupils.length === 1 ? 'Schüler*in' : 'Schüler*innen'}
                  </span>
                  <ChevronRight
                    className="w-4 h-4 text-on-surface-muted group-hover:text-on-surface group-hover:translate-x-0.5 transition-all shrink-0"
                    aria-hidden="true"
                  />
                </button>
              ) : (
                <div className="flex items-center gap-2 min-w-0 py-1">
                  <span className="text-sm font-extrabold text-on-surface">
                    Klasse {group.name}
                  </span>
                  <span className="text-2xs font-bold text-on-surface-muted">
                    {group.pupils.length}{' '}
                    {group.pupils.length === 1 ? 'Schüler*in' : 'Schüler*innen'}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-2.5 shrink-0">
                {onBulkAction && recordableInGroup.length > 0 && (
                  <button
                    type="button"
                    onClick={() => selectGroupPupils(recordableInGroup)}
                    aria-label={`Ganze Klasse ${group.name} auswählen`}
                    className="pressable focus-ring min-h-[44px] px-3 py-1 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-2xs font-bold text-on-surface transition"
                  >
                    Ganze Klasse
                  </button>
                )}
                <span className="hidden sm:inline text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
                  Status · Aktionen
                </span>
              </div>
            </div>

            <div className="divide-y divide-hairline">
              {group.pupils.map((pupil) => {
                const isSelected = multiSelectMode && selectedPupilIds.has(pupil.id);
                const activeAbsence = activeAbsenceByPupilId.get(pupil.id);
                const isAbsent = Boolean(activeAbsence);
                const absencePillDetails = activeAbsence
                  ? [
                      activeAbsence.timeRangeLabel,
                      activeAbsence.excused ? 'Entschuldigt' : 'Unentschuldigt',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '';
                const absenceTooltip = activeAbsence
                  ? [
                      'WebUntis Abwesenheit',
                      activeAbsence.timeRangeLabel,
                      activeAbsence.excused ? 'Entschuldigt' : 'Unentschuldigt',
                      activeAbsence.reason,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : undefined;

                const canInteractWithNamePill =
                  (multiSelectMode && pupil.canRecord) ||
                  (!multiSelectMode && Boolean(onOpenProfile));

                const namePillContent = (
                  <>
                    <span className="text-sm sm:text-base font-extrabold truncate">
                      {pupil.fullName}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-0.5 text-2xs font-extrabold uppercase tracking-wide ${
                        pupil.rank
                          ? 'border border-black/15 bg-black/15 text-current'
                          : 'bg-surface-3 text-on-surface-variant'
                      }`}
                      title="Bestätigter Konferenzrang (falls vorhanden)"
                    >
                      {pupil.rank ?? 'Ausstehend'}
                    </span>
                    {onOpenProfile && !multiSelectMode && (
                      <User className="w-3.5 h-3.5 opacity-75 shrink-0" aria-hidden="true" />
                    )}
                  </>
                );

                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: Row click is a pointer shortcut; keyboard users toggle selection via the Checkbox inside.
                  // biome-ignore lint/a11y/useKeyWithClickEvents: Keyboard selection is provided by the inner Checkbox control.
                  <div
                    key={pupil.id}
                    data-absent={isAbsent ? 'true' : undefined}
                    onClick={
                      multiSelectMode && pupil.canRecord
                        ? () => togglePupilSelection(pupil)
                        : undefined
                    }
                    className={`px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors border-l-2 ${
                      isSelected
                        ? 'bg-emerald-500/10 border-l-emerald-400 hover:bg-emerald-500/15'
                        : 'border-l-transparent hover:bg-surface-1/40'
                    } ${multiSelectMode && pupil.canRecord ? 'cursor-pointer' : ''}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {multiSelectMode && (
                        <Checkbox
                          checked={isSelected}
                          aria-label={`${pupil.fullName} auswählen`}
                          disabled={!pupil.canRecord}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePupilSelection(pupil);
                          }}
                          className={isSelected ? '' : 'bg-surface-0'}
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {canInteractWithNamePill ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (multiSelectMode) {
                                  togglePupilSelection(pupil);
                                } else {
                                  onOpenProfile?.(pupil.id);
                                }
                              }}
                              title={
                                multiSelectMode
                                  ? `${pupil.fullName} auswählen`
                                  : 'Schülerprofil & Verhaltenspyramide öffnen'
                              }
                              className={`pressable focus-ring min-h-[44px] inline-flex items-center gap-2 rounded-2xl border-2 px-3.5 py-1.5 shadow-xs transition ${rankClass(pupil.rank)}`}
                            >
                              {namePillContent}
                            </button>
                          ) : (
                            <div
                              className={`inline-flex items-center gap-2 rounded-2xl border-2 px-3.5 py-1.5 shadow-xs ${rankClass(pupil.rank)}`}
                            >
                              {namePillContent}
                            </div>
                          )}
                          {activeAbsence && (
                            <span
                              data-testid="pupil-absent-badge"
                              title={absenceTooltip}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-1 border border-hairline text-on-surface-variant text-2xs font-semibold tabular leading-tight"
                            >
                              <CalendarX className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>
                                Abwesend{absencePillDetails ? ` · ${absencePillDetails}` : ''}
                              </span>
                            </span>
                          )}
                          {pupil.stage && (
                            <InfoPopover
                              stopPropagation
                              label={`Stufe ${pupil.stage.level > 0 ? `+${pupil.stage.level}` : pupil.stage.level} – Details anzeigen`}
                              triggerClassName={`px-2 py-0.5 rounded-lg border text-2xs font-bold ${stageClass(pupil.stage.level)}`}
                              trigger={
                                <>
                                  Stufe{' '}
                                  {pupil.stage.level > 0
                                    ? `+${pupil.stage.level}`
                                    : pupil.stage.level}
                                </>
                              }
                            >
                              {`${pupil.stage.title} · Verhaltensnote: ${pupil.stage.behaviorGrade}`}
                            </InfoPopover>
                          )}
                          {pupil.activeIncident && (
                            <InfoPopover
                              stopPropagation
                              label={`${pupil.activeIncident.kind === 'cooldown' ? 'Cool-Down aktiv' : 'Time-Out aktiv'} – Aufgabe anzeigen`}
                              triggerClassName={`px-2 py-0.5 rounded-lg border text-2xs font-bold ${
                                pupil.activeIncident.kind === 'cooldown'
                                  ? 'bg-sky-500/15 text-info border-sky-500/40'
                                  : 'bg-rose-500/15 text-critical border-rose-500/40'
                              }`}
                              trigger={
                                <>
                                  {pupil.activeIncident.kind === 'cooldown'
                                    ? 'Cool-Down aktiv'
                                    : 'Time-Out aktiv'}
                                </>
                              }
                            >
                              {pupil.activeIncident.taskAssignment || 'Keine Aufgabe hinterlegt'}
                            </InfoPopover>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs font-semibold text-on-surface-muted">
                          <span className="inline-flex items-center gap-1" title="Grüne Karten">
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                              aria-hidden="true"
                            />
                            {pupil.counts.green} Grün
                          </span>
                          <span className="inline-flex items-center gap-1" title="Gelbe Karten">
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-400"
                              aria-hidden="true"
                            />
                            {pupil.counts.yellow} Gelb
                          </span>
                          <span className="inline-flex items-center gap-1" title="Rote Karten">
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-rose-400"
                              aria-hidden="true"
                            />
                            {pupil.counts.red} Rot
                          </span>
                          <StatusIndicator
                            tone="muted"
                            icon={<Clock className="w-2.5 h-2.5 text-warning" />}
                            count={pupil.counts.timeout}
                            label="Time-Out"
                            labelVisibility="visible"
                            title="Time-Outs"
                          />
                          <StatusIndicator
                            tone="muted"
                            icon={<Snowflake className="w-2.5 h-2.5 text-info" />}
                            count={pupil.counts.cooldown}
                            label="Cool-Down"
                            labelVisibility="visible"
                            title="Cool-Downs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* biome-ignore lint/a11y/noStaticElementInteractions: Stops pointer clicks on action buttons from bubbling to the row selection handler. */}
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: Only stops click propagation; child buttons handle keyboard activation. */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex flex-wrap sm:flex-nowrap gap-1.5 w-full lg:w-auto shrink-0"
                    >
                      {ACTION_STYLES.map((style) => (
                        <button
                          key={style.action}
                          type="button"
                          onClick={() => onAction(pupil, style.action)}
                          disabled={!pupil.canRecord}
                          title={
                            pupil.canRecord ? style.title : 'Keine Berechtigung für diese Klasse'
                          }
                          aria-label={`${style.label} für ${pupil.fullName} – ${style.title}`}
                          className={`pressable focus-ring min-h-[48px] flex-1 basis-[calc(33%-0.25rem)] sm:flex-none sm:min-w-[56px] rounded-xl border px-1.5 py-1.5 text-2xs font-bold leading-none transition flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 disabled:cursor-not-allowed ${
                            multiSelectMode ? 'card-action-muted' : style.className
                          }`}
                        >
                          {style.icon}
                          <span>{style.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {onBulkAction && (
        <BulkCardActionBar
          selectedCount={selectedPupils.length}
          skippedAbsentCount={skippedAbsentPupils.length}
          selectedAbsentCount={selectedAbsentCount}
          onIncludeAbsent={skippedAbsentPupils.length > 0 ? handleIncludeAbsent : undefined}
          onClearSelection={clearSelection}
          onIssueGreen={() => onBulkAction(selectedPupils, 'green')}
          onIssueYellow={() => onBulkAction(selectedPupils, 'yellow')}
        />
      )}
    </div>
  );
};

export const AllClassesBehaviorPanel = React.memo(AllClassesBehaviorPanelComponent);
AllClassesBehaviorPanel.displayName = 'AllClassesBehaviorPanel';
