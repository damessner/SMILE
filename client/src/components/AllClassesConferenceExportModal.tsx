import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { X, Printer, RefreshCw, Layers, Download } from 'lucide-react';
import {
  type ConferenceObservationRound,
  type ConferencePupilSummary,
  SchoolClass,
  User,
} from '../types';
import { getConferenceSummary, getAllClasses } from '../services/api';
import {
  buildConferenceExportClasses,
  buildConferenceExportHtml,
  type ConferenceExportFilter,
} from '../lib/conferenceExportHtml';
import { formatDeAtDate } from '../lib/dateFormat';
import { Button, Dialog, IconButton, Meter, StatusBanner } from './ui';

interface ClassConferenceData {
  classInfo: SchoolClass;
  totalClassTeachers: number;
  isAuthorized: boolean;
  summary: ConferencePupilSummary[];
  loading: boolean;
  error: string | null;
}

interface AllClassesConferenceExportModalProps {
  classes: SchoolClass[];
  currentUser?: User;
  roundName?: string | null;
  submissionDeadline?: string | null;
  officialConferenceDate?: string | null;
  onClose: () => void;
}

export const AllClassesConferenceExportModal: React.FC<AllClassesConferenceExportModalProps> = ({
  classes,
  roundName = null,
  submissionDeadline = null,
  officialConferenceDate = null,
  onClose,
}) => {
  const [dataMap, setDataMap] = useState<Map<number, ClassConferenceData>>(new Map());
  const [loadingAll, setLoadingAll] = useState(true);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [exportFilter, setExportFilter] = useState<ConferenceExportFilter>('all');
  const [fallbackRound, setFallbackRound] = useState<ConferenceObservationRound | null>(null);
  const [allClassesList, setAllClassesList] = useState<SchoolClass[]>(() =>
    classes.filter((c) => c.name !== 'LW' && (c.grade === undefined || c.grade > 0)),
  );
  const [classesResolved, setClassesResolved] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    getAllClasses()
      .then((cls) => {
        if (isMounted && Array.isArray(cls) && cls.length > 0) {
          const valid = cls.filter(
            (c) => c.name !== 'LW' && (c.grade === undefined || c.grade > 0),
          );
          setAllClassesList(valid);
        }
      })
      .catch((err) => {
        console.warn('Fehler beim Laden aller Klassen, verwende übergebene Klassen:', err);
      })
      .finally(() => {
        if (isMounted) setClassesResolved(true);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Ensure all 15 classes are included in the conference export
  const targetClasses = useMemo(
    () =>
      (allClassesList.length > 0 ? allClassesList : classes).filter(
        (c) => c.name !== 'LW' && (c.grade === undefined || c.grade > 0),
      ),
    [allClassesList, classes],
  );

  const exportClasses = useMemo(
    () =>
      buildConferenceExportClasses(
        targetClasses.map((cls) => {
          const classEntry = dataMap.get(cls.id);
          return {
            classInfo: cls,
            totalClassTeachers: classEntry?.totalClassTeachers || 0,
            summary: classEntry?.summary || [],
          };
        }),
        exportFilter,
      ),
    [targetClasses, dataMap, exportFilter],
  );

  const failedClasses = useMemo(
    () => targetClasses.filter((cls) => Boolean(dataMap.get(cls.id)?.error)),
    [targetClasses, dataMap],
  );
  const loadErrors = useMemo(
    () =>
      failedClasses.map((cls) => ({
        id: cls.id,
        name: cls.name,
        error: dataMap.get(cls.id)?.error as string,
      })),
    [failedClasses, dataMap],
  );
  const hasLoadErrors = !loadingAll && loadErrors.length > 0;
  const exportDisabled = loadingAll || retryingFailed || hasLoadErrors;

  const displayRoundName = roundName?.trim() || fallbackRound?.name?.trim() || 'Aktuelle Runde';
  const effectiveSubmissionDeadline = submissionDeadline ?? fallbackRound?.endsOn ?? null;
  const displaySubmissionDeadline = formatDeAtDate(effectiveSubmissionDeadline);
  const displayConferenceDate = formatDeAtDate(officialConferenceDate);

  const loadAllClassData = async (targetCls: SchoolClass[], isCancelled: () => boolean) => {
    if (targetCls.length === 0) {
      if (!isCancelled()) setLoadingAll(false);
      return;
    }
    setLoadingAll(true);
    const initialMap = new Map<number, ClassConferenceData>();
    targetCls.forEach((cls) => {
      initialMap.set(cls.id, {
        classInfo: cls,
        totalClassTeachers: 0,
        isAuthorized: false,
        summary: [],
        loading: true,
        error: null,
      });
    });
    setDataMap(new Map(initialMap));

    // Fetch summaries in parallel
    await Promise.all(
      targetCls.map(async (cls) => {
        try {
          const res = await getConferenceSummary(cls.id);
          if (isCancelled()) return;
          if (res.round) {
            setFallbackRound((prev) => prev ?? res.round);
          }
          setDataMap((prev) => {
            const next = new Map(prev);
            next.set(cls.id, {
              classInfo: cls,
              totalClassTeachers: res.totalClassTeachers || 0,
              isAuthorized: !!res.isAuthorized,
              summary: res.summary || [],
              loading: false,
              error: null,
            });
            return next;
          });
        } catch (err: any) {
          if (isCancelled()) return;
          setDataMap((prev) => {
            const next = new Map(prev);
            next.set(cls.id, {
              classInfo: cls,
              totalClassTeachers: 0,
              isAuthorized: false,
              summary: [],
              loading: false,
              error: err.message || 'Konnte nicht geladen werden',
            });
            return next;
          });
        }
      }),
    );

    if (!isCancelled()) {
      setLoadingAll(false);
    }
  };

  const retryFailedClasses = useCallback(async () => {
    if (loadingAll || retryingFailed || failedClasses.length === 0) return;
    setRetryingFailed(true);

    setDataMap((prev) => {
      const next = new Map(prev);
      failedClasses.forEach((cls) => {
        const existing = next.get(cls.id);
        if (existing) {
          next.set(cls.id, { ...existing, loading: true });
        }
      });
      return next;
    });

    await Promise.all(
      failedClasses.map(async (cls) => {
        try {
          const res = await getConferenceSummary(cls.id);
          if (!isMountedRef.current) return;
          if (res.round) {
            setFallbackRound((prev) => prev ?? res.round);
          }
          setDataMap((prev) => {
            const next = new Map(prev);
            next.set(cls.id, {
              classInfo: cls,
              totalClassTeachers: res.totalClassTeachers || 0,
              isAuthorized: !!res.isAuthorized,
              summary: res.summary || [],
              loading: false,
              error: null,
            });
            return next;
          });
        } catch (err: any) {
          if (!isMountedRef.current) return;
          setDataMap((prev) => {
            const next = new Map(prev);
            next.set(cls.id, {
              classInfo: cls,
              totalClassTeachers: 0,
              isAuthorized: false,
              summary: [],
              loading: false,
              error: err.message || 'Konnte nicht geladen werden',
            });
            return next;
          });
        }
      }),
    );

    if (isMountedRef.current) {
      setRetryingFailed(false);
    }
  }, [loadingAll, retryingFailed, failedClasses]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Re-load all class summaries when resolved class lists change.
  useEffect(() => {
    if (!classesResolved) return;
    let cancelled = false;
    loadAllClassData(targetClasses, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [classesResolved, allClassesList, classes]);

  const handlePrint = () => {
    if (exportDisabled) return;
    window.print();
  };

  const filterLabel =
    exportFilter === 'after'
      ? 'Konferenz-Abschlussprotokoll'
      : exportFilter === 'before'
        ? 'Vorkonferenz-Übersicht (Voten)'
        : 'Konferenzprotokoll & Votenübersicht';

  const handleDownloadHtml = () => {
    if (exportDisabled) return;

    const html = buildConferenceExportHtml({
      classes: exportClasses,
      filterLabel,
      generatedAt: `${currentDateStr}, ${currentTimeStr} Uhr`,
      exportFilter,
      roundName: displayRoundName,
      submissionDeadline: effectiveSubmissionDeadline,
      officialConferenceDate,
    });

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `SMILE_Gesamtexport_${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const currentDateStr = new Date().toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const currentTimeStr = new Date().toLocaleTimeString('de-AT', {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <Dialog
      onClose={onClose}
      labelledBy="all-classes-export-title"
      printIsolated
      backdropId="all-classes-export-modal-backdrop"
      backdropClassName="p-0 sm:p-4 backdrop-blur-md overflow-y-auto print:static print:inset-auto print:p-0 print:m-0 print:bg-white print:overflow-visible print:block"
      panelId="all-classes-export-card"
      panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-5xl max-h-[96vh] flex flex-col shadow-2xl overflow-hidden print:m-0 print:p-0 print:border-none print:shadow-none print:bg-white print:max-h-none print:w-full print:max-w-none print:overflow-visible print:block"
    >
      {/* Print Page Styles for automatic multi-page pagination per class */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 6mm 8mm 6mm 8mm;
          }
          html, body {
            height: auto !important;
            min-height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
            color: #000000 !important;
            print-color-adjust: exact !important;
            -webkit-print-color-adjust: exact !important;
          }
          #all-classes-export-modal-backdrop {
            position: static !important;
            inset: auto !important;
            padding: 0 !important;
            margin: 0 !important;
            background: transparent !important;
            overflow: visible !important;
            display: block !important;
            width: 100% !important;
            max-width: none !important;
            height: auto !important;
            min-height: auto !important;
            max-height: none !important;
          }
          #all-classes-export-card {
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            background: white !important;
            max-height: none !important;
            height: auto !important;
            overflow: visible !important;
            width: 100% !important;
            max-width: none !important;
            display: block !important;
          }
          #printable-all-classes-report {
            overflow: visible !important;
            padding: 0 !important;
            margin: 0 !important;
            background: white !important;
            display: block !important;
            width: 100% !important;
          }
          .print-class-page {
            page-break-before: auto !important;
            break-before: auto !important;
            page-break-after: always !important;
            break-after: page !important;
            box-sizing: border-box !important;
            display: block !important;
            padding: 4mm 0 !important;
            margin: 0 !important;
          }
          .print-class-page:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          .print-class-page table {
            width: 100% !important;
            border-collapse: collapse !important;
          }
          .print-class-page thead {
            display: table-header-group !important;
          }
          .print-class-page tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .print-signature-footer {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      {/* Modal Controls Header (Hidden in Print) */}
      <div className="p-4 border-b border-hairline flex flex-wrap items-center justify-between gap-3 bg-surface-1/90 no-print">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-caution/15 text-caution flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="all-classes-export-title"
              className="font-bold text-on-surface text-sm flex items-center gap-2"
            >
              <span>Gesamtexport Konferenz (Alle Klassen)</span>
              <span className="text-sm px-2 py-0.5 rounded-full bg-surface-2 text-on-surface-variant border border-hairline-strong">
                {targetClasses.length} Klassen
              </span>
            </h2>
            <p className="text-sm text-on-surface-muted">
              Druckfertiges Konferenzprotokoll · Automatischer Seitenumbruch je Klasse
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Filter Toggle */}
          <div className="flex items-center p-1 rounded-xl bg-surface-2 border border-hairline-strong text-sm font-semibold">
            <button
              type="button"
              aria-pressed={exportFilter === 'all'}
              onClick={() => setExportFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition ${
                exportFilter === 'all'
                  ? 'bg-accent text-on-accent font-bold'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              Vollständig
            </button>
            <button
              type="button"
              aria-pressed={exportFilter === 'before'}
              onClick={() => setExportFilter('before')}
              className={`px-3 py-1.5 rounded-lg transition ${
                exportFilter === 'before'
                  ? 'bg-accent text-on-accent font-bold'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
              title="Fokus auf abgegebene Lehrkräfte-Voten vor dem Notenbeschluss"
            >
              Vor Konferenz
            </button>
            <button
              type="button"
              aria-pressed={exportFilter === 'after'}
              onClick={() => setExportFilter('after')}
              className={`px-3 py-1.5 rounded-lg transition ${
                exportFilter === 'after'
                  ? 'bg-accent text-on-accent font-bold'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
              title="Fokus auf bestätigte Konferenz-Endränge und Beschlüsse"
            >
              Nach Konferenz
            </button>
          </div>

          <Button
            variant="primary"
            size="sm"
            onClick={handlePrint}
            disabled={exportDisabled}
            className="rounded-xl px-4 py-2 gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>Drucken / Als PDF speichern</span>
          </Button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            disabled={exportDisabled}
            className="px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 disabled:opacity-50 text-on-surface font-bold text-sm flex items-center gap-1.5 transition border border-hairline-strong"
            title="Druckfertige HTML-Datei (automatischer Seitenumbruch je Klasse) herunterladen"
          >
            <Download className="w-4 h-4" />
            <span>HTML herunterladen</span>
          </button>

          <IconButton
            label="Schließen"
            tooltip
            variant="secondary"
            onClick={onClose}
            className="text-on-surface-muted hover:text-on-surface bg-surface-2 hover:bg-surface-3 border-transparent"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>
      </div>

      {/* Loading Progress State */}
      {loadingAll && (
        <div className="p-8 flex flex-col items-center justify-center gap-3 text-on-surface-muted no-print">
          <RefreshCw className="w-8 h-8 text-accent animate-spin" />
          <span className="font-semibold text-sm">Lade Konferenzdaten für alle Klassen...</span>
        </div>
      )}

      {hasLoadErrors && (
        <StatusBanner
          tone="error"
          className="m-4 p-3 no-print"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={retryFailedClasses}
              disabled={retryingFailed}
              className="rounded-xl gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingFailed ? 'animate-spin' : ''}`} />
              <span>
                {retryingFailed ? 'Wird geladen...' : 'Fehlgeschlagene Klassen erneut laden'}
              </span>
            </Button>
          }
        >
          <div className="font-bold mb-1">
            Export gesperrt: nicht alle Klassen konnten geladen werden.
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {loadErrors.map((entry) => (
              <li key={entry.id}>
                Klasse {entry.name}: {entry.error}
              </li>
            ))}
          </ul>
        </StatusBanner>
      )}

      {/* Scrollable Printable Document Content */}
      <div
        id="printable-all-classes-report"
        className="flex-1 overflow-y-auto p-4 sm:p-6 bg-surface-0 text-on-surface print:bg-white print:overflow-visible print:p-0"
      >
        {exportClasses.map((exportClass) => {
          const classEntry =
            exportClass.classId !== undefined ? dataMap.get(exportClass.classId) : undefined;
          const {
            className,
            kvInfo,
            totalPupils,
            totalClassTeachers,
            confirmedCount,
            openDecisionCount,
            lehrlingCount,
            geselleCount,
            meisterCount,
            pctLehrling,
            pctGeselle,
            pctMeister,
            pupils,
          } = exportClass;

          return (
            <div
              key={exportClass.classId ?? className}
              className="print-class-page print-paper bg-white rounded-2xl p-5 mb-8 last:mb-0 shadow-lg border border-hairline text-on-surface print:shadow-none print:border-none print:rounded-none print:p-0 font-sans"
            >
              <div>
                {classEntry?.error && (
                  <StatusBanner
                    tone="error"
                    liveMode="off"
                    className="mb-3 rounded border-rose-300 bg-rose-50 p-2 text-rose-800 print:hidden"
                  >
                    Klasse {className} konnte nicht geladen werden: {classEntry.error}
                  </StatusBanner>
                )}
                {/* Class Page Header */}
                <div className="flex items-start justify-between border-b-2 border-hairline pb-2 mb-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-base tracking-tight text-accent">
                        SMILE
                      </span>
                      <span className="text-2xs px-2 py-0.5 rounded bg-surface-1 border border-hairline-strong font-bold text-on-surface-variant">
                        MS Weissenbach
                      </span>
                      <span className="text-2xs text-on-surface-muted font-medium">
                        · {displayRoundName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 mt-1">
                      <h3 className="text-lg font-black uppercase tracking-tight text-accent">
                        Klasse {className}
                      </h3>
                      <span className="text-sm px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-900 border border-amber-300">
                        {filterLabel}
                      </span>
                    </div>
                  </div>
                  <div className="text-right text-2xs text-on-surface-muted leading-tight">
                    <div>
                      <strong>Klassenvorstand:</strong> {kvInfo}
                    </div>
                    <div>
                      <strong>Schülerzahl:</strong> {totalPupils} · <strong>Lehrkräfte:</strong>{' '}
                      {totalClassTeachers}
                    </div>
                    <div>
                      <strong>Stichtag:</strong> {displaySubmissionDeadline} ·{' '}
                      <strong>Konferenz:</strong> {displayConferenceDate}
                    </div>
                  </div>
                </div>

                {/* Summary Statistics Card */}
                <div className="bg-surface-1 border border-hairline-strong rounded-xl p-2 mb-2.5 text-2xs">
                  <div className="flex items-center justify-between font-bold mb-1.5 text-on-surface">
                    <span>
                      {exportFilter === 'after'
                        ? `Klassenstatistik (${confirmedCount} bestätigte Beschlüsse · ${openDecisionCount} offen)`
                        : `Klassenstatistik (${totalPupils} Schüler*innen · ${confirmedCount} Beschlüsse bestätigt, ${openDecisionCount} offen)`}
                    </span>
                    <span className="text-on-surface-muted font-normal text-2xs">
                      Stand: {currentDateStr}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center mb-1.5">
                    <div className="bg-white border border-rose-200 rounded-lg p-1 shadow-2xs">
                      <span className="text-2xs uppercase font-bold text-rose-700 block">
                        <span className="inline-block w-2 h-2 rounded-full bg-rose-500 mr-1 align-middle" />
                        Lehrling
                      </span>
                      <strong className="text-sm font-extrabold text-on-surface">
                        {lehrlingCount}
                      </strong>
                      <span className="text-2xs text-on-surface-muted ml-1">({pctLehrling}%)</span>
                    </div>

                    <div className="bg-white border border-blue-200 rounded-lg p-1 shadow-2xs">
                      <span className="text-2xs uppercase font-bold text-blue-700 block">
                        <span className="inline-block w-2 h-2 rounded-full bg-blue-500 mr-1 align-middle" />
                        Geselle
                      </span>
                      <strong className="text-sm font-extrabold text-on-surface">
                        {geselleCount}
                      </strong>
                      <span className="text-2xs text-on-surface-muted ml-1">({pctGeselle}%)</span>
                    </div>

                    <div className="bg-white border border-amber-200 rounded-lg p-1 shadow-2xs">
                      <span className="text-2xs uppercase font-bold text-amber-700 block">
                        <span className="inline-block w-2 h-2 rounded-full bg-accent mr-1 align-middle" />
                        Meister
                      </span>
                      <strong className="text-sm font-extrabold text-on-surface">
                        {meisterCount}
                      </strong>
                      <span className="text-2xs text-on-surface-muted ml-1">({pctMeister}%)</span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full h-2.5 bg-surface-2 rounded-full overflow-hidden flex border border-hairline-strong">
                    {pctLehrling > 0 && (
                      <Meter decorative value={pctLehrling} className="bg-rose-500 h-full" />
                    )}
                    {pctGeselle > 0 && (
                      <Meter decorative value={pctGeselle} className="bg-blue-500 h-full" />
                    )}
                    {pctMeister > 0 && (
                      <Meter decorative value={pctMeister} className="bg-amber-400 h-full" />
                    )}
                  </div>
                </div>

                {/* Pupil Table with Visualized Votes */}
                {pupils.length === 0 ? (
                  <div className="py-8 text-center text-on-surface-muted text-sm italic">
                    {exportFilter === 'after' && totalPupils > 0
                      ? 'Noch keine bestätigten Konferenz-Beschlüsse für diese Klasse vorhanden.'
                      : 'Keine Schüler*innen in dieser Klasse eingetragen.'}
                  </div>
                ) : (
                  <table className="w-full text-left text-2xs border-collapse border border-hairline-strong">
                    <caption className="sr-only">Konferenzübersicht Klasse {className}</caption>
                    <thead>
                      <tr className="bg-surface-1 text-on-surface text-2xs uppercase border-b border-hairline-strong font-bold">
                        <th
                          scope="col"
                          className="py-1 px-1.5 border-r border-hairline-strong w-6 text-center"
                        >
                          Nr.
                        </th>
                        <th
                          scope="col"
                          className="py-1 px-1.5 border-r border-hairline-strong font-bold"
                        >
                          Schüler*in
                        </th>
                        <th
                          scope="col"
                          className="py-1 px-1.5 border-r border-hairline-strong w-24 text-center font-bold"
                        >
                          Beteiligung
                        </th>
                        {exportFilter !== 'after' && (
                          <th
                            scope="col"
                            className="py-1 px-2 border-r border-hairline-strong w-44 text-center font-bold"
                          >
                            Voten je Kategorie (Lehrkräfte)
                          </th>
                        )}
                        {exportFilter !== 'after' && (
                          <th
                            scope="col"
                            className="py-1 px-1.5 border-r border-hairline-strong w-24 text-center font-bold"
                          >
                            Vorschlag
                          </th>
                        )}
                        {exportFilter !== 'before' && (
                          <th
                            scope="col"
                            className="py-1 px-1.5 border-r border-hairline-strong w-28 text-center font-bold"
                          >
                            Konferenz-Beschluss
                          </th>
                        )}
                        <th scope="col" className="py-1 px-1.5">
                          Karten &amp; Anmerkung
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pupils.map((pupil, pIdx) => {
                        const totalVotes =
                          pupil.lehrlingVotes + pupil.geselleVotes + pupil.meisterVotes;
                        const effectiveRank = pupil.confirmedRank ?? pupil.suggestedRank;

                        let rankBadgeClass = 'bg-rose-100 text-rose-800 border-rose-300';
                        if (effectiveRank === 'Meister')
                          rankBadgeClass = 'bg-amber-100 text-amber-900 border-amber-300';
                        else if (effectiveRank === 'Geselle')
                          rankBadgeClass = 'bg-blue-100 text-blue-900 border-blue-300';

                        return (
                          <tr
                            key={pupil.id ?? pupil.index}
                            className={`border-b border-hairline ${
                              pIdx % 2 === 1 ? 'bg-surface-1/60' : 'bg-white'
                            }`}
                          >
                            <td className="py-1 px-1.5 border-r border-hairline text-center text-on-surface-muted text-2xs">
                              {pupil.index}
                            </td>
                            <th
                              scope="row"
                              className="py-1 px-1.5 border-r border-hairline text-left font-bold text-on-surface truncate max-w-[130px]"
                            >
                              {pupil.name}
                            </th>
                            <td className="py-1 px-1.5 border-r border-hairline text-center font-semibold text-2xs">
                              {pupil.participation}
                            </td>
                            {/* Visualized Votes per Category per Pupil */}
                            {exportFilter !== 'after' && (
                              <td className="py-1 px-2 border-r border-hairline">
                                {totalVotes > 0 ? (
                                  <div className="flex flex-col gap-0.5">
                                    {/* Mini visual distribution bar */}
                                    <div className="w-full h-2 rounded bg-surface-2 overflow-hidden flex border border-hairline-strong">
                                      {pupil.pctLehrling > 0 && (
                                        <Meter
                                          decorative
                                          value={pupil.pctLehrling}
                                          className="bg-rose-500 h-full"
                                          title={`Lehrling: ${pupil.lehrlingVotes} (${pupil.pctLehrling}%)`}
                                        />
                                      )}
                                      {pupil.pctGeselle > 0 && (
                                        <Meter
                                          decorative
                                          value={pupil.pctGeselle}
                                          className="bg-blue-500 h-full"
                                          title={`Geselle: ${pupil.geselleVotes} (${pupil.pctGeselle}%)`}
                                        />
                                      )}
                                      {pupil.pctMeister > 0 && (
                                        <Meter
                                          decorative
                                          value={pupil.pctMeister}
                                          className="bg-amber-400 h-full"
                                          title={`Meister: ${pupil.meisterVotes} (${pupil.pctMeister}%)`}
                                        />
                                      )}
                                    </div>
                                    {/* Vote counts & % label */}
                                    <div className="flex items-center justify-between text-2xs font-bold text-on-surface-muted">
                                      <span
                                        className={
                                          pupil.lehrlingVotes > 0
                                            ? 'text-rose-700'
                                            : 'text-on-surface-muted'
                                        }
                                      >
                                        {pupil.lehrlingVotes} L{' '}
                                        {pupil.pctLehrling > 0 ? `(${pupil.pctLehrling}%)` : ''}
                                      </span>
                                      <span
                                        className={
                                          pupil.geselleVotes > 0
                                            ? 'text-blue-700'
                                            : 'text-on-surface-muted'
                                        }
                                      >
                                        {pupil.geselleVotes} G{' '}
                                        {pupil.pctGeselle > 0 ? `(${pupil.pctGeselle}%)` : ''}
                                      </span>
                                      <span
                                        className={
                                          pupil.meisterVotes > 0
                                            ? 'text-amber-700'
                                            : 'text-on-surface-muted'
                                        }
                                      >
                                        {pupil.meisterVotes} M{' '}
                                        {pupil.pctMeister > 0 ? `(${pupil.pctMeister}%)` : ''}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-2xs text-on-surface-muted italic block text-center">
                                    Keine Voten
                                  </span>
                                )}
                              </td>
                            )}
                            {/* Suggested Rank */}
                            {exportFilter !== 'after' && (
                              <td className="py-1 px-1.5 border-r border-hairline text-center">
                                <span className="text-2xs font-semibold text-on-surface-variant">
                                  {pupil.suggestedRank}
                                </span>
                                {pupil.hasRedCardDemotion && (
                                  <span className="block text-2xs font-bold text-rose-600">
                                    (Rangabzug Karten)
                                  </span>
                                )}
                              </td>
                            )}
                            {/* Conference Decision / Confirmed Rank */}
                            {exportFilter !== 'before' && (
                              <td className="py-1 px-1.5 border-r border-hairline text-center">
                                {pupil.confirmedRank ? (
                                  <div className="inline-flex items-center gap-1">
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-2xs font-bold border uppercase ${rankBadgeClass}`}
                                    >
                                      ✓ {pupil.confirmedRank}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-2xs font-medium text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                                    ○ Ausstehend
                                  </span>
                                )}
                              </td>
                            )}
                            {/* Cards & Notes */}
                            <td className="py-1 px-1.5 text-2xs text-on-surface-muted">
                              <div className="flex items-center gap-1">
                                {pupil.redCards > 0 && (
                                  <span className="px-1 rounded bg-rose-700 text-white font-bold text-2xs">
                                    {pupil.redCards} Rot
                                  </span>
                                )}
                                {pupil.yellowCards > 0 && (
                                  <span className="px-1 rounded bg-amber-700 text-white font-bold text-2xs">
                                    {pupil.yellowCards} Gelb
                                  </span>
                                )}
                                <span className="truncate max-w-[120px] text-on-surface-muted print:whitespace-normal print:overflow-visible print:max-w-none">
                                  {pupil.note}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Class Page Signature Footer */}
              <div className="print-signature-footer mt-3 pt-2 border-t border-hairline-strong flex items-center justify-between text-2xs text-on-surface-muted">
                <div>
                  <span>
                    Erstellt am: {currentDateStr} um {currentTimeStr} Uhr · SMILE Konferenzprotokoll
                  </span>
                </div>
                <div className="flex items-center gap-6">
                  <span>Klassenvorstand: ____________________</span>
                  <span>Konferenzleitung: ____________________</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
};
