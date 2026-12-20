import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { SchoolClass } from '../../types';
import { BehaviorTagBadge } from '../BehaviorTagBadge';
import { escapeCsvCell } from '../../lib/csvExport';
import { getTimeoutStatusPresentation } from '../../lib/timeoutStatus';
import {
  exportTimeoutHistoryCsv,
  getTimeoutHistory,
  type TimeoutHistoryExportParams,
  type TimeoutHistoryPageResponse,
  type TimeoutHistoryParams,
} from '../../services/api';
import { LiveRegion, SearchInput, formatCountStatus } from '../ui';

export type HistoryDatePreset = '48h' | '7d' | '30d' | 'school_year' | 'custom';
export type HistoryKindFilter = 'all' | 'timeout' | 'cooldown';

const PAGE_SIZE = 50;

const DATE_PRESET_LABELS: Record<HistoryDatePreset, string> = {
  '48h': '48 Stunden',
  '7d': '7 Tage',
  '30d': '30 Tage',
  school_year: 'Schuljahr',
  custom: 'Benutzerdefiniert',
};

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Computes the `from` YYYY-MM-DD query boundary for a date range preset.
 * Returns `undefined` for `48h` (backend default 48-hour window) and `custom` (explicit user inputs).
 */
export function computeHistoryDateFrom(
  preset: HistoryDatePreset,
  now: Date = new Date(),
): string | undefined {
  if (preset === '48h' || preset === 'custom') return undefined;
  if (preset === '7d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    return toLocalIsoDate(d);
  }
  if (preset === '30d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 30);
    return toLocalIsoDate(d);
  }
  // Austrian school year starts on September 1.
  const startYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return `${startYear}-09-01`;
}

function formatDateTimeDe(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleDateString('de-AT')} ${date.toLocaleTimeString('de-AT', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

/**
 * Builds a UTF-8 German-Excel-dialect CSV string (`;` delimiter, `\r\n` newlines)
 * with formula-injection protection via `escapeCsvCell`, including Status and Verhaltenstag.
 */
export function buildTimeoutHistoryCsv(items: TimeoutItem[]): string {
  const header = [
    'Schüler*in',
    'Klasse',
    'Art',
    'Status',
    'Verhaltenstag',
    'Gesendet am',
    'Gesendet von',
    'Arbeitsauftrag / Notiz',
    'Erledigt am',
    'Erledigt von',
    'Rückmeldung',
  ];
  const rows = items.map((h) => [
    h.pupil_name,
    h.class_name,
    h.kind === 'cooldown' ? 'Cool-Down' : 'Time-Out',
    getTimeoutStatusPresentation(h.status).label,
    h.tag_label ?? '',
    formatDateTimeDe(h.sent_at),
    h.sent_by_short,
    h.task_assignment,
    h.resolved_at ? formatDateTimeDe(h.resolved_at) : '',
    h.resolved_by_short ?? '',
    h.resolution_note ?? '',
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(';')).join('\r\n');
}

function normalizeHistoryPage(
  raw: unknown,
  fallbackLimit: number,
  fallbackOffset: number,
): TimeoutHistoryPageResponse<TimeoutItem> {
  if (Array.isArray(raw)) {
    return {
      items: raw as TimeoutItem[],
      total: fallbackOffset + raw.length,
      limit: fallbackLimit,
      offset: fallbackOffset,
      hasMore: false,
    };
  }
  if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
    const page = raw as TimeoutHistoryPageResponse<TimeoutItem>;
    const items = page.items;
    const total = typeof page.total === 'number' ? page.total : fallbackOffset + items.length;
    return {
      items,
      total,
      limit: typeof page.limit === 'number' ? page.limit : fallbackLimit,
      offset: typeof page.offset === 'number' ? page.offset : fallbackOffset,
      hasMore: Boolean(page.hasMore),
    };
  }
  return {
    items: [],
    total: 0,
    limit: fallbackLimit,
    offset: fallbackOffset,
    hasMore: false,
  };
}

function appendUniqueItems(existing: TimeoutItem[], incoming: TimeoutItem[]): TimeoutItem[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export interface LernwerkstattHistoryPanelProps {
  defaultHistory: TimeoutItem[];
  defaultTotal?: number;
  defaultHasMore?: boolean;
  classes: SchoolClass[];
  refreshKey: number;
  canDeleteTimeout: (item: Pick<TimeoutItem, 'sent_by_teacher_id'>) => boolean;
  onDeleteTimeout: (id: string, pupilName: string) => void;
}

export const LernwerkstattHistoryPanel: React.FC<LernwerkstattHistoryPanelProps> = ({
  defaultHistory,
  defaultTotal,
  defaultHasMore,
  classes,
  refreshKey,
  canDeleteTimeout,
  onDeleteTimeout,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [selectedKind, setSelectedKind] = useState<HistoryKindFilter>('all');
  const [datePreset, setDatePreset] = useState<HistoryDatePreset>('48h');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');

  // Filtered view pagination state
  const [filteredItems, setFilteredItems] = useState<TimeoutItem[] | null>(null);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [filteredHasMore, setFilteredHasMore] = useState(false);
  const [loadingFiltered, setLoadingFiltered] = useState(false);

  // Default 48h view extra pages (loaded on demand via "Mehr laden")
  const [extraDefaultState, setExtraDefaultState] = useState<{
    items: TimeoutItem[];
    total: number;
    hasMore: boolean;
  } | null>(null);

  const [loadingMore, setLoadingMore] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const fetchGenerationRef = useRef(0);
  const failedActionRef = useRef<'load' | 'loadMore' | 'export' | null>(null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  // Reset extra default-view pages whenever defaultHistory or refreshKey updates.
  useEffect(() => {
    void refreshKey;
    void defaultHistory;
    setExtraDefaultState(null);
  }, [defaultHistory, refreshKey]);

  const dateRangeError = useMemo(() => {
    if (datePreset === 'custom' && customFrom && customTo && customFrom > customTo) {
      return 'Das Startdatum darf nicht nach dem Enddatum liegen.';
    }
    return null;
  }, [datePreset, customFrom, customTo]);

  const hasActiveFilters = Boolean(
    debouncedSearch || selectedClassId !== '' || selectedKind !== 'all' || datePreset !== '48h',
  );

  const activeFilterParams = useMemo((): TimeoutHistoryExportParams => {
    const params: TimeoutHistoryExportParams = {};
    if (debouncedSearch) params.q = debouncedSearch;
    if (selectedClassId) params.classId = Number(selectedClassId);
    if (selectedKind !== 'all') params.kind = selectedKind;
    if (datePreset === 'custom') {
      if (customFrom) params.from = customFrom;
      if (customTo) params.to = customTo;
    } else {
      const fromDate = computeHistoryDateFrom(datePreset);
      if (fromDate) params.from = fromDate;
    }
    return params;
  }, [debouncedSearch, selectedClassId, selectedKind, datePreset, customFrom, customTo]);

  const classOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of classes) {
      map.set(c.id, c.name);
    }
    for (const item of defaultHistory) {
      if (!map.has(item.class_id)) {
        map.set(item.class_id, item.class_name);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de-AT'));
  }, [classes, defaultHistory]);

  useEffect(() => {
    void refreshKey;
    void retryToken;
    setExportNotice(null);

    if (!hasActiveFilters) {
      fetchGenerationRef.current += 1;
      failedActionRef.current = null;
      setFilteredItems(null);
      setFilteredTotal(0);
      setFilteredHasMore(false);
      setLoadingFiltered(false);
      setLoadingMore(false);
      setFilterError(null);
      return;
    }

    if (dateRangeError) {
      fetchGenerationRef.current += 1;
      setLoadingFiltered(false);
      return;
    }

    const generation = ++fetchGenerationRef.current;
    const params: TimeoutHistoryParams = {
      ...activeFilterParams,
      limit: PAGE_SIZE,
      offset: 0,
      includeMeta: true,
    };

    setLoadingFiltered(true);
    setLoadingMore(false);
    setFilterError(null);

    getTimeoutHistory(params)
      .then((raw) => {
        if (fetchGenerationRef.current !== generation) return;
        const page = normalizeHistoryPage(raw, PAGE_SIZE, 0);
        failedActionRef.current = null;
        setFilteredItems(page.items);
        setFilteredTotal(page.total);
        setFilteredHasMore(page.hasMore);
      })
      .catch((err: unknown) => {
        if (fetchGenerationRef.current !== generation) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Verlauf konnte nicht geladen werden.';
        failedActionRef.current = 'load';
        setFilterError(message);
      })
      .finally(() => {
        if (fetchGenerationRef.current === generation) {
          setLoadingFiltered(false);
        }
      });
  }, [hasActiveFilters, activeFilterParams, dateRangeError, refreshKey, retryToken]);

  const displayedItems = hasActiveFilters
    ? (filteredItems ?? [])
    : (extraDefaultState?.items ?? defaultHistory);
  const historyLiveStatus = filterError
    ? ''
    : loadingFiltered
      ? 'Lade Verlauf…'
      : formatCountStatus(displayedItems.length, {
          singular: 'Lernwerkstatt-Eintrag gefunden.',
          plural: 'Lernwerkstatt-Einträge gefunden.',
          zero: hasActiveFilters
            ? 'Keine Lernwerkstatt-Einträge für die gewählten Filter gefunden.'
            : 'Keine Lernwerkstatt-Einträge in den letzten 48 Stunden.',
        });

  const totalCount = hasActiveFilters
    ? filteredTotal
    : (extraDefaultState?.total ?? defaultTotal ?? defaultHistory.length);

  const hasMore = hasActiveFilters
    ? filteredHasMore
    : (extraDefaultState?.hasMore ?? defaultHasMore ?? false);

  const handleDatePresetChange = (nextPreset: HistoryDatePreset) => {
    setDatePreset(nextPreset);
    if (nextPreset === 'custom' && !customFrom && !customTo) {
      const today = new Date();
      const thirtyDaysAgo = new Date(today);
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      setCustomFrom(toLocalIsoDate(thirtyDaysAgo));
      setCustomTo(toLocalIsoDate(today));
    }
  };

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || dateRangeError) return;
    const generation = fetchGenerationRef.current;
    const nextOffset = displayedItems.length;
    setLoadingMore(true);
    setFilterError(null);

    try {
      const params: TimeoutHistoryParams = {
        ...activeFilterParams,
        limit: PAGE_SIZE,
        offset: nextOffset,
        includeMeta: true,
      };
      const raw = await getTimeoutHistory(params);
      if (fetchGenerationRef.current !== generation) return;
      const page = normalizeHistoryPage(raw, PAGE_SIZE, nextOffset);
      failedActionRef.current = null;
      if (hasActiveFilters) {
        setFilteredItems((prev) => appendUniqueItems(prev ?? [], page.items));
        setFilteredTotal(page.total);
        setFilteredHasMore(page.hasMore);
      } else {
        setExtraDefaultState((prev) => {
          const base = prev?.items ?? defaultHistory;
          return {
            items: appendUniqueItems(base, page.items),
            total: page.total,
            hasMore: page.hasMore,
          };
        });
      }
    } catch (err: unknown) {
      if (fetchGenerationRef.current !== generation) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Weitere Einträge konnten nicht geladen werden.';
      failedActionRef.current = 'loadMore';
      setFilterError(message);
    } finally {
      if (fetchGenerationRef.current === generation) {
        setLoadingMore(false);
      }
    }
  }, [loadingMore, hasMore, dateRangeError, displayedItems.length, activeFilterParams, hasActiveFilters, defaultHistory]);

  const handleExportCsv = useCallback(async () => {
    if (exportingCsv || totalCount === 0 || dateRangeError) return;
    setExportingCsv(true);
    setFilterError(null);
    setExportNotice(null);

    try {
      const { blob, filename, truncated } = await exportTimeoutHistoryCsv(activeFilterParams);
      failedActionRef.current = null;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `lernwerkstatt_verlauf_${toLocalIsoDate(new Date())}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      if (truncated) {
        setExportNotice(
          'Hinweis: Der CSV-Export wurde auf 10.000 Einträge begrenzt. Bitte grenzen Sie den Zeitraum weiter ein, um alle Datensätze zu erhalten.',
        );
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'CSV-Export konnte nicht erstellt werden.';
      failedActionRef.current = 'export';
      setFilterError(message);
    } finally {
      setExportingCsv(false);
    }
  }, [exportingCsv, totalCount, dateRangeError, activeFilterParams]);

  const handleRetry = () => {
    if (failedActionRef.current === 'loadMore') {
      void handleLoadMore();
      return;
    }
    if (failedActionRef.current === 'export') {
      void handleExportCsv();
      return;
    }
    setRetryToken((prev) => prev + 1);
  };

  const remainingCount = Math.max(0, totalCount - displayedItems.length);
  const nextBatchCount = Math.min(PAGE_SIZE, remainingCount > 0 ? remainingCount : PAGE_SIZE);
  const progressPercent =
    totalCount > 0 ? Math.min(100, Math.round((displayedItems.length / totalCount) * 100)) : 0;

  const headerCountLabel =
    totalCount > displayedItems.length || hasMore
      ? `${displayedItems.length} von ${totalCount} Einträgen`
      : totalCount === 1
        ? '1 Eintrag'
        : `${totalCount} Einträge`;

  const visibleError = dateRangeError ?? filterError;

  return (
    <section className="bg-surface-1 border border-hairline rounded-2xl shadow-md overflow-hidden">
      {/* Card Header */}
      <div className="px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-hairline">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-surface-2 border border-hairline flex items-center justify-center text-accent shrink-0">
            <Clock className="w-4 h-4" aria-hidden="true" />
          </div>
          <h2 className="font-bold text-on-surface text-base tracking-tight">
            Lernwerkstatt-Verlauf
          </h2>
          <span
            data-testid="history-count-badge"
            className="px-2.5 py-0.5 rounded-full bg-surface-2 border border-hairline text-2xs font-semibold text-on-surface-variant tabular"
          >
            {headerCountLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleExportCsv()}
          disabled={totalCount === 0 || exportingCsv || Boolean(dateRangeError)}
          className="pressable focus-ring h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-semibold text-on-surface inline-flex items-center gap-2 transition tabular disabled:opacity-45 disabled:pointer-events-none"
        >
          {exportingCsv ? (
            <Loader2 className="w-3.5 h-3.5 text-accent animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
          )}
          <span>
            {exportingCsv
              ? 'Exportiere…'
              : totalCount > 0
                ? `CSV exportieren (${totalCount})`
                : 'CSV exportieren'}
          </span>
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="px-4 sm:px-5 py-3 bg-surface-lowest/45 border-b border-hairline flex flex-wrap items-center gap-2.5">
        {/* Pupil search */}
        <SearchInput
          value={searchInput}
          onChange={setSearchInput}
          onClear={() => {
            setSearchInput('');
            setDebouncedSearch('');
          }}
          placeholder="Schüler*in suchen…"
          aria-label="Schüler*in im Verlauf suchen"
          clearLabel="Suche leeren"
          className="relative flex-1 min-w-[200px]"
          inputClassName="field focus-ring w-full h-9 pl-8 pr-8 rounded-xl bg-surface-lowest text-xs text-on-surface placeholder:text-on-surface-muted transition"
          clearButtonClassName="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 min-w-6 min-h-6 rounded-lg text-on-surface-variant hover:text-on-surface"
        />

        {/* Class filter */}
        <select
          aria-label="Klasse filtern"
          value={selectedClassId}
          onChange={(e) => setSelectedClassId(e.target.value)}
          className="field focus-ring h-9 px-2.5 rounded-xl bg-surface-lowest text-xs text-on-surface cursor-pointer transition"
        >
          <option value="">Alle Klassen</option>
          {classOptions.map((c) => (
            <option key={c.id} value={String(c.id)}>
              Klasse {c.name}
            </option>
          ))}
        </select>

        {/* Kind filter */}
        <select
          aria-label="Art filtern"
          value={selectedKind}
          onChange={(e) => setSelectedKind(e.target.value as HistoryKindFilter)}
          className="field focus-ring h-9 px-2.5 rounded-xl bg-surface-lowest text-xs text-on-surface cursor-pointer transition"
        >
          <option value="all">Alle</option>
          <option value="timeout">Time-Out</option>
          <option value="cooldown">Cool-Down</option>
        </select>

        {/* Date range preset */}
        <select
          aria-label="Zeitraum filtern"
          value={datePreset}
          onChange={(e) => handleDatePresetChange(e.target.value as HistoryDatePreset)}
          className="field focus-ring h-9 px-2.5 rounded-xl bg-surface-lowest text-xs text-on-surface cursor-pointer transition"
        >
          {(Object.keys(DATE_PRESET_LABELS) as HistoryDatePreset[]).map((preset) => (
            <option key={preset} value={preset}>
              {DATE_PRESET_LABELS[preset]}
            </option>
          ))}
        </select>

        {/* Inline custom date range pickers */}
        {datePreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 bg-accent-dim/10 border border-accent-dim/35 rounded-xl px-2.5 py-1">
            <label
              htmlFor="lw-history-from"
              className="flex items-center gap-1.5 text-2xs font-semibold text-accent"
            >
              <span>Von</span>
              <input
                id="lw-history-from"
                type="date"
                aria-label="Von Datum"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="field focus-ring h-7 px-2 rounded-lg bg-surface-lowest text-xs text-on-surface tabular"
              />
            </label>
            <span className="text-on-surface-variant" aria-hidden="true">
              –
            </span>
            <label
              htmlFor="lw-history-to"
              className="flex items-center gap-1.5 text-2xs font-semibold text-accent"
            >
              <span>Bis</span>
              <input
                id="lw-history-to"
                type="date"
                aria-label="Bis Datum"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="field focus-ring h-7 px-2 rounded-lg bg-surface-lowest text-xs text-on-surface tabular"
              />
            </label>
          </div>
        )}
      </div>

      {visibleError && (
        <div
          role="alert"
          className="mx-4 sm:mx-5 mt-3 rounded-xl bg-critical/10 border border-critical/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-critical-soft"
        >
          <div className="flex items-center gap-2 min-w-0">
            <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
            <span>{visibleError}</span>
          </div>
          {!dateRangeError && filterError && (
            <button
              type="button"
              onClick={handleRetry}
              className="pressable focus-ring h-8 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 shrink-0 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Erneut versuchen</span>
            </button>
          )}
        </div>
      )}

      {exportNotice && (
        <div
          role="status"
          className="mx-4 sm:mx-5 mt-3 rounded-xl bg-accent-dim/15 border border-accent-dim/35 px-3.5 py-2.5 flex items-center gap-2 text-xs text-accent"
        >
          <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{exportNotice}</span>
        </div>
      )}

      <LiveRegion visuallyHidden debounceMs={200} announceOnMount={false}>
        {historyLiveStatus}
      </LiveRegion>

      {loadingFiltered ? (
        <div className="py-10 text-center text-xs text-on-surface-variant">Lade Verlauf…</div>
      ) : displayedItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-on-surface-variant">
          {hasActiveFilters
            ? 'Keine Lernwerkstatt-Einträge für die gewählten Filter gefunden.'
            : 'Keine Lernwerkstatt-Einträge in den letzten 48 Stunden.'}
        </div>
      ) : (
        <div className="divide-y divide-hairline max-h-[28rem] overflow-y-auto px-4 sm:px-5">
          {displayedItems.map((h) => {
            const sentTime = new Date(h.sent_at).toLocaleTimeString('de-AT', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const resolvedTime = h.resolved_at
              ? new Date(h.resolved_at).toLocaleTimeString('de-AT', {
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : null;
            const sentDate = new Date(h.sent_at).toLocaleDateString('de-AT');
            const statusPresentation = getTimeoutStatusPresentation(h.status);
            const cleanResolutionNote = h.resolution_note?.trim();

            return (
              <div key={h.id} className="py-3.5 flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-sm text-on-surface">{h.pupil_name}</span>
                    <span className="text-2xs font-medium text-on-surface-variant bg-surface-2 px-2 py-0.5 rounded">
                      Klasse {h.class_name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-2xs font-bold ${
                        h.kind === 'cooldown'
                          ? 'bg-info/15 text-info'
                          : 'bg-critical/15 text-critical-soft'
                      }`}
                    >
                      {h.kind === 'cooldown' ? 'Cool-Down' : 'Time-Out'}
                    </span>
                    {h.tag_label && (
                      <BehaviorTagBadge
                        label={h.tag_label}
                        targetType={h.kind === 'cooldown' ? 'cooldown' : 'timeout'}
                      />
                    )}
                    {h.retroactive && (
                      <span className="rounded-full bg-surface-3 px-2 py-0.5 text-2xs font-bold text-on-surface-variant">
                        Nachtrag
                      </span>
                    )}
                    <span className="text-2xs text-on-surface-variant tabular">
                      von {h.sent_by_short} · {sentDate}, {sentTime}
                      {resolvedTime ? ` – ${resolvedTime}` : ''} Uhr
                    </span>
                  </div>

                  <p className="text-xs text-on-surface-variant italic selectable">
                    &bdquo;{h.task_assignment}&ldquo;
                  </p>

                  {statusPresentation.showResolution &&
                    (cleanResolutionNote || h.resolved_by_short) && (
                      <div
                        className={`text-xs ${statusPresentation.feedbackTextClass} flex items-start gap-1.5 pt-0.5`}
                      >
                        {statusPresentation.tone === 'critical' ? (
                          <AlertCircle
                            className="w-3.5 h-3.5 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                        ) : (
                          <CheckCircle2
                            className="w-3.5 h-3.5 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                        )}
                        <span className="selectable">
                          {cleanResolutionNote ? `Rückmeldung: ${cleanResolutionNote}` : null}
                          {cleanResolutionNote && h.resolved_by_short ? ' · ' : null}
                          {h.resolved_by_short
                            ? `${statusPresentation.actorPrefix ?? 'Erledigt von'} ${h.resolved_by_short}`
                            : null}
                        </span>
                      </div>
                    )}
                </div>

                <div className="flex items-center gap-2 shrink-0 pt-0.5">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-2xs font-bold ${statusPresentation.badgeClass}`}
                  >
                    {statusPresentation.label}
                  </span>
                  {canDeleteTimeout(h) && (
                    <button
                      type="button"
                      onClick={() => onDeleteTimeout(h.id, h.pupil_name)}
                      className="icon-button pressable focus-ring text-critical-soft"
                      title="Eintrag löschen (z. B. versehentlich doppelt erfasst)"
                      aria-label={`Time-Out von ${h.pupil_name} löschen`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Pagination Footer */}
      {!loadingFiltered && (hasMore || totalCount > displayedItems.length) && (
        <div className="px-4 sm:px-5 py-3.5 bg-surface-lowest/45 border-t border-hairline flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xs text-on-surface-variant tabular">
              {displayedItems.length} von {totalCount} Einträgen geladen
            </span>
            <div
              className="w-32 sm:w-36 h-1.5 bg-surface-3 rounded-full overflow-hidden"
              aria-hidden="true"
            >
              <div
                className="h-full bg-accent-dim rounded-full transition-all w-[var(--progress-width)]"
                style={{ '--progress-width': `${progressPercent}%` } as React.CSSProperties}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore || Boolean(dateRangeError)}
            className="pressable focus-ring h-9 px-3.5 rounded-xl border border-accent text-accent hover:bg-accent-dim/10 text-xs font-semibold inline-flex items-center gap-2 transition tabular disabled:opacity-45 disabled:pointer-events-none"
          >
            {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>
              {loadingMore ? 'Lade weitere…' : `Mehr laden (${nextBatchCount} weitere)`}
            </span>
          </button>
        </div>
      )}
    </section>
  );
};
