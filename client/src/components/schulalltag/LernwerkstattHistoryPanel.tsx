import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  RotateCcw,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { SchoolClass } from '../../types';
import { BehaviorTagBadge } from '../BehaviorTagBadge';
import { escapeCsvCell } from '../../lib/csvExport';
import { getTimeoutStatusPresentation } from '../../lib/timeoutStatus';
import {
  downloadTimeoutHistoryCsv,
  getTimeoutHistoryPage,
  type TimeoutHistoryParams,
} from '../../services/api';

export type HistoryDatePreset = '48h' | '7d' | '30d' | 'school_year';
export type HistoryKindFilter = 'all' | 'timeout' | 'cooldown';

const PAGE_SIZE = 200;

const DATE_PRESET_LABELS: Record<HistoryDatePreset, string> = {
  '48h': '48 Stunden',
  '7d': '7 Tage',
  '30d': '30 Tage',
  school_year: 'Schuljahr',
};

function toLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Computes the `from` YYYY-MM-DD query boundary for a date range preset.
 * Returns `undefined` for `48h` so the backend applies its default 48-hour window.
 */
export function computeHistoryDateFrom(
  preset: HistoryDatePreset,
  now: Date = new Date(),
): string | undefined {
  if (preset === '48h') return undefined;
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

export interface LernwerkstattHistoryPanelProps {
  defaultHistory: TimeoutItem[];
  classes: SchoolClass[];
  refreshKey: number;
  canDeleteTimeout: (item: Pick<TimeoutItem, 'sent_by_teacher_id'>) => boolean;
  onDeleteTimeout: (id: string, pupilName: string) => void;
}

export const LernwerkstattHistoryPanel: React.FC<LernwerkstattHistoryPanelProps> = ({
  defaultHistory,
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

  const [filteredItems, setFilteredItems] = useState<TimeoutItem[] | null>(null);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingFiltered, setLoadingFiltered] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);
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

  const hasActiveFilters = Boolean(
    debouncedSearch || selectedClassId !== '' || selectedKind !== 'all' || datePreset !== '48h',
  );

  const buildFilterParams = useCallback((): Omit<TimeoutHistoryParams, 'limit' | 'offset'> => {
    const params: Omit<TimeoutHistoryParams, 'limit' | 'offset'> = {};
    if (debouncedSearch) params.q = debouncedSearch;
    if (selectedClassId) params.classId = Number(selectedClassId);
    if (selectedKind !== 'all') params.kind = selectedKind;
    const fromDate = computeHistoryDateFrom(datePreset);
    if (fromDate) params.from = fromDate;
    return params;
  }, [debouncedSearch, selectedClassId, selectedKind, datePreset]);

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
    if (!hasActiveFilters) {
      fetchGenerationRef.current += 1;
      failedActionRef.current = null;
      setFilteredItems(null);
      setTotalCount(null);
      setHasMore(false);
      setLoadingFiltered(false);
      setLoadingMore(false);
      setFilterError(null);
      return;
    }

    const generation = ++fetchGenerationRef.current;
    const params: TimeoutHistoryParams = {
      ...buildFilterParams(),
      limit: PAGE_SIZE,
      offset: 0,
    };

    setLoadingFiltered(true);
    setLoadingMore(false);
    setFilterError(null);

    getTimeoutHistoryPage<TimeoutItem>(params)
      .then((page) => {
        if (fetchGenerationRef.current !== generation) return;
        const items = Array.isArray(page?.items) ? page.items : [];
        const total = typeof page?.total === 'number' ? page.total : items.length;
        failedActionRef.current = null;
        setFilteredItems(items);
        setTotalCount(total);
        setHasMore(Boolean(page?.hasMore));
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
  }, [hasActiveFilters, buildFilterParams, refreshKey, retryToken]);

  const displayedItems = hasActiveFilters ? (filteredItems ?? []) : defaultHistory;
  const effectiveTotal = hasActiveFilters ? (totalCount ?? displayedItems.length) : defaultHistory.length;
  const isTruncated = effectiveTotal > displayedItems.length;
  const remainingCount = Math.max(0, effectiveTotal - displayedItems.length);

  const handleLoadMore = useCallback(async () => {
    if (!hasActiveFilters || !hasMore || loadingMore || loadingFiltered) return;
    const generation = fetchGenerationRef.current;
    const currentItems = filteredItems ?? [];
    setLoadingMore(true);
    setFilterError(null);

    try {
      const page = await getTimeoutHistoryPage<TimeoutItem>({
        ...buildFilterParams(),
        limit: PAGE_SIZE,
        offset: currentItems.length,
      });
      if (fetchGenerationRef.current !== generation) return;
      const incoming = Array.isArray(page?.items) ? page.items : [];
      const seen = new Set(currentItems.map((item) => item.id));
      const merged = [...currentItems, ...incoming.filter((item) => !seen.has(item.id))];
      const total = typeof page?.total === 'number' ? page.total : merged.length;
      failedActionRef.current = null;
      setFilteredItems(merged);
      setTotalCount(total);
      setHasMore(Boolean(page?.hasMore) && merged.length < total);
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
  }, [hasActiveFilters, hasMore, loadingMore, loadingFiltered, filteredItems, buildFilterParams]);

  const handleExportCsv = useCallback(async () => {
    if (effectiveTotal === 0 || exportingCsv) return;
    setExportingCsv(true);
    setFilterError(null);

    try {
      const { blob, filename } = await downloadTimeoutHistoryCsv(buildFilterParams());
      failedActionRef.current = null;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `lernwerkstatt_verlauf_${datePreset}_${toLocalIsoDate(new Date())}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'CSV-Export konnte nicht heruntergeladen werden.';
      failedActionRef.current = 'export';
      setFilterError(message);
    } finally {
      setExportingCsv(false);
    }
  }, [effectiveTotal, exportingCsv, buildFilterParams, datePreset]);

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

  return (
    <section className="bg-surface-1 border border-hairline rounded-2xl p-4 sm:p-5 shadow-md space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <h2 className="font-bold text-on-surface text-base flex flex-wrap items-center gap-2 shrink-0">
          <Clock className="w-4 h-4 text-on-surface-variant" aria-hidden="true" />
          <span>Lernwerkstatt-Verlauf</span>
          <span className="px-2.5 py-0.5 rounded-full bg-surface-3 border border-hairline text-2xs font-semibold text-on-surface-variant tabular">
            {isTruncated
              ? `${displayedItems.length} von ${effectiveTotal} Einträgen`
              : effectiveTotal}
          </span>
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pupil search */}
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Schüler*in suchen…"
              aria-label="Schüler*in im Verlauf suchen"
              className="field focus-ring h-9 pl-8 pr-7 rounded-xl bg-surface-lowest text-xs text-on-surface placeholder:text-on-surface-muted w-44 sm:w-48 transition"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Suche leeren"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                }}
                className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-on-surface-variant hover:text-on-surface"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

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
            onChange={(e) => setDatePreset(e.target.value as HistoryDatePreset)}
            className="field focus-ring h-9 px-2.5 rounded-xl bg-surface-lowest text-xs text-on-surface cursor-pointer transition"
          >
            {(Object.keys(DATE_PRESET_LABELS) as HistoryDatePreset[]).map((preset) => (
              <option key={preset} value={preset}>
                {DATE_PRESET_LABELS[preset]}
              </option>
            ))}
          </select>

          {/* CSV export */}
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={effectiveTotal === 0 || exportingCsv}
            className="pressable focus-ring h-9 px-3.5 rounded-xl bg-(--btn-primary-bg) hover:bg-(--btn-primary-bg-hover) text-(--btn-primary-fg) text-xs font-semibold inline-flex items-center gap-1.5 transition shadow-sm disabled:opacity-45 disabled:pointer-events-none tabular"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {exportingCsv
                ? 'Exportiere…'
                : effectiveTotal > 0
                  ? `CSV exportieren (${effectiveTotal})`
                  : 'CSV exportieren'}
            </span>
          </button>
        </div>
      </div>

      {filterError && (
        <div
          role="alert"
          className="rounded-xl bg-critical/10 border border-critical/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-critical-soft"
        >
          <div className="flex items-center gap-2 min-w-0">
            <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
            <span>{filterError}</span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="pressable focus-ring h-8 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 shrink-0 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Erneut versuchen</span>
          </button>
        </div>
      )}

      {loadingFiltered ? (
        <div className="py-8 text-center text-xs text-on-surface-variant border-t border-hairline">
          Lade Verlauf…
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="py-8 text-center text-xs text-on-surface-variant border-t border-hairline">
          {hasActiveFilters
            ? 'Keine Lernwerkstatt-Einträge für die gewählten Filter gefunden.'
            : 'Keine Lernwerkstatt-Einträge in den letzten 48 Stunden.'}
        </div>
      ) : (
        <>
          <div className="divide-y divide-hairline border-t border-hairline max-h-[28rem] overflow-y-auto pr-1">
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
                      <span className="text-xs text-on-surface-variant">Klasse {h.class_name}</span>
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

          {hasMore && (
            <div className="pt-3 border-t border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-xs text-on-surface-variant tabular">
                Zeige 1–{displayedItems.length} von {effectiveTotal} Einträgen · CSV exportiert alle{' '}
                {effectiveTotal} Einträge
              </p>
              <button
                type="button"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
                className="pressable focus-ring h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-semibold text-on-surface inline-flex items-center justify-center shrink-0 transition disabled:opacity-45 disabled:pointer-events-none tabular"
              >
                {loadingMore
                  ? 'Lade weitere…'
                  : remainingCount > 0
                    ? `Mehr laden (${remainingCount} weitere)`
                    : 'Mehr laden'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
