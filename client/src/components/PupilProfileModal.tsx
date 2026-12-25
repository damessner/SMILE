import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Printer,
  Download,
  Sparkles,
  Crown,
  Clock,
  FileText,
  Send,
  Trash2,
  Info,
  AlertTriangle,
  Search,
  RotateCcw,
  Calendar,
  Tag,
} from 'lucide-react';
import { BehaviorStage, PupilBehaviorProfile, PupilBehaviorAction, User } from '../types';
import { BehaviorPyramid } from './BehaviorPyramid';
import { BehaviorTagBadge, BehaviorTagPicker } from './BehaviorTagPicker';
import { useBehaviorTags } from '../hooks/useBehaviorTags';
import { CardNoteEditor, canEditCardNote } from './schulalltag/CardNoteEditor';
import { getPupilBehaviorProfile, savePupilBehaviorAction, deletePupilBehaviorAction } from '../services/api';
import {
  isBrowserOffline,
  isOfflineOrNetworkError,
  isRecoverableMutationError,
} from '../services/networkErrors';
import { offlineOutbox } from '../services/offlineOutbox';
import {
  describePupilHistoryFilter,
  downloadPupilProfileCsv,
  type PupilProfileFilterState,
} from '../lib/pupilProfileExport';
import { PupilDossierPrintModal } from './PupilDossierPrintModal';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmDialog';
import {
  Button,
  Dialog,
  FormField,
  IconButton,
  LiveRegion,
  SegmentedTabs,
  TabPanel,
  focusSafeTarget,
  formatCountStatus,
} from './ui';

export type PupilHistoryEntryType = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown';

export interface PupilHistoryFilter {
  types?: PupilHistoryEntryType[];
  startDate?: string;
  endDate?: string;
  tagId?: string;
  query?: string;
}

export interface PupilProfileModalProps {
  pupilId: number;
  currentUser: User;
  isKv?: boolean;
  initialTab?: 'pyramid' | 'actions' | 'history';
  initialHistoryFilter?: PupilHistoryFilter;
  onClose: () => void;
  onRefreshParent?: () => void;
}

const HISTORY_TYPE_OPTIONS: Array<{
  key: PupilHistoryEntryType;
  label: string;
  activeClass: string;
}> = [
  { key: 'green', label: 'Grün', activeClass: 'bg-emerald-500/20 text-positive border-emerald-400/50' },
  { key: 'yellow', label: 'Gelb', activeClass: 'bg-amber-500/20 text-caution border-amber-400/50' },
  { key: 'red', label: 'Rot', activeClass: 'bg-rose-500/20 text-critical border-rose-400/50' },
  { key: 'timeout', label: 'Time-Out', activeClass: 'bg-orange-500/20 text-warning border-orange-400/50' },
  { key: 'cooldown', label: 'Cool-Down', activeClass: 'bg-sky-500/20 text-info border-sky-400/50' },
];

function parseLocalDayBound(isoDate: string, bound: 'start' | 'end'): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d =
    bound === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export const PupilProfileModal: React.FC<PupilProfileModalProps> = ({
  pupilId,
  currentUser,
  isKv,
  initialTab = 'pyramid',
  initialHistoryFilter,
  onClose,
  onRefreshParent,
}) => {
  const toast = useToast();
  const confirm = useConfirm();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<PupilBehaviorProfile | null>(null);
  const [activeTab, setActiveTab] = useState<'pyramid' | 'actions' | 'history'>(initialTab);
  const [selectedStage, setSelectedStage] = useState<BehaviorStage | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);

  // Tab 3 (Karten- & Vorfallshistorie) filter state
  const [historyTypes, setHistoryTypes] = useState<PupilHistoryEntryType[]>(
    () => initialHistoryFilter?.types ?? [],
  );
  const [historyStartDate, setHistoryStartDate] = useState<string>(
    () => initialHistoryFilter?.startDate ?? '',
  );
  const [historyEndDate, setHistoryEndDate] = useState<string>(
    () => initialHistoryFilter?.endDate ?? '',
  );
  const [historyTagId, setHistoryTagId] = useState<string>(
    () => initialHistoryFilter?.tagId ?? '',
  );
  const [historyQuery, setHistoryQuery] = useState<string>(
    () => initialHistoryFilter?.query ?? '',
  );

  // New action form state
  const [actionNotes, setActionNotes] = useState('');
  const [actionTagId, setActionTagId] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const { tags: behaviorTags } = useBehaviorTags();

  const loadProfile = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await getPupilBehaviorProfile(pupilId);
      setProfile(data);
      // Select the pupil's active dominant stage by default
      const dominant = data.stages.find((s) => s.level === data.calculation.currentStage);
      if (dominant) setSelectedStage(dominant);
      else if (data.stages.length > 0) setSelectedStage(data.stages[0]);
    } catch {
      const message = 'Das Schülerprofil konnte nicht geladen werden. Bitte versuchen Sie es erneut.';
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
  }, [pupilId]);

  const availableHistoryTags = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of profile?.cards ?? []) {
      if (c.tag_id && c.tag_label) map.set(c.tag_id, c.tag_label);
    }
    for (const ti of profile?.timeouts ?? []) {
      if (ti.tag_id && ti.tag_label) map.set(ti.tag_id, ti.tag_label);
    }
    return [...map.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'de'));
  }, [profile]);

  const hasActiveHistoryFilter =
    historyTypes.length > 0 ||
    historyStartDate !== '' ||
    historyEndDate !== '' ||
    historyTagId !== '' ||
    historyQuery.trim() !== '';

  const toggleHistoryType = (type: PupilHistoryEntryType) => {
    setHistoryTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    );
  };

  const allHistoryTypeBtnRef = useRef<HTMLButtonElement>(null);

  const resetHistoryFilters = () => {
    setHistoryTypes([]);
    setHistoryStartDate('');
    setHistoryEndDate('');
    setHistoryTagId('');
    setHistoryQuery('');
    focusSafeTarget(allHistoryTypeBtnRef.current);
  };

  const { filteredCards, filteredTimeouts } = useMemo(() => {
    const allCards = profile?.cards ?? [];
    const allTimeouts = profile?.timeouts ?? [];
    const startMs = historyStartDate ? parseLocalDayBound(historyStartDate, 'start') : null;
    const endMs = historyEndDate ? parseLocalDayBound(historyEndDate, 'end') : null;
    const q = historyQuery.trim().toLowerCase();
    const typeSet = historyTypes.length > 0 ? new Set(historyTypes) : null;

    const matchesDate = (tsStr: string) => {
      const ms = new Date(tsStr).getTime();
      if (Number.isNaN(ms)) return true;
      if (startMs !== null && ms < startMs) return false;
      if (endMs !== null && ms > endMs) return false;
      return true;
    };

    const nextCards = allCards.filter((c) => {
      if (typeSet && !typeSet.has(c.card_type)) return false;
      if (!matchesDate(c.created_at)) return false;
      if (historyTagId && c.tag_id !== historyTagId) return false;
      if (q) {
        const hay = [
          c.note ?? '',
          c.tag_label ?? '',
          c.teacher_short ?? '',
          c.teacher_name ?? '',
          c.card_type,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const nextTimeouts = allTimeouts.filter((ti) => {
      const entryType: PupilHistoryEntryType = ti.kind === 'cooldown' ? 'cooldown' : 'timeout';
      if (typeSet && !typeSet.has(entryType)) return false;
      if (!matchesDate(ti.sent_at)) return false;
      if (historyTagId && ti.tag_id !== historyTagId) return false;
      if (q) {
        const hay = [
          ti.task_assignment ?? '',
          ti.resolution_note ?? '',
          ti.tag_label ?? '',
          ti.sent_by_short ?? '',
          entryType,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return { filteredCards: nextCards, filteredTimeouts: nextTimeouts };
  }, [profile, historyTypes, historyStartDate, historyEndDate, historyTagId, historyQuery]);

  const handleRecordAction = async (
    stage: BehaviorStage,
    notesSnapshot?: string,
    tagIdSnapshot?: string | null,
  ) => {
    if (!stage) return;
    const trimmedNotes = (notesSnapshot !== undefined ? notesSnapshot : actionNotes).trim() || undefined;
    const effectiveTagId = tagIdSnapshot !== undefined ? tagIdSnapshot : actionTagId;
    const payload = {
      stageLevel: stage.level,
      stageTitle: stage.title,
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      status: 'completed',
      ...(effectiveTagId ? { tagId: effectiveTagId } : {}),
    };

    const enqueueStageAction = () => {
      offlineOutbox.enqueue({
        kind: 'stage_action',
        label: `Maßnahme „${stage.title}“${profile?.pupil?.fullName ? ` für ${profile.pupil.fullName}` : ''}`,
        pupilName: profile?.pupil?.fullName,
        className: profile?.pupil?.className,
        detail: trimmedNotes,
        path: `/pupils/${pupilId}/actions`,
        payload,
      });
      setActionNotes('');
      setActionTagId(null);
      toast.info(`Maßnahme „${stage.title}“ lokal in Warteschlange gespeichert.`);
    };

    if (isBrowserOffline()) {
      enqueueStageAction();
      return;
    }

    try {
      setSubmittingAction(true);
      await savePupilBehaviorAction(pupilId, payload);
      toast.success(`Maßnahme „${stage.title}“ erfolgreich dokumentiert.`);
      setActionNotes('');
      setActionTagId(null);
      await loadProfile();
      onRefreshParent?.();
    } catch (err: any) {
      if (isOfflineOrNetworkError(err)) {
        enqueueStageAction();
        return;
      }
      const msg = err?.message || 'Fehler beim Dokumentieren der Maßnahme';
      if (isRecoverableMutationError(err)) {
        toast.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => handleRecordAction(stage, trimmedNotes ?? '', effectiveTagId),
          },
        });
      } else {
        toast.error(msg);
      }
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleDeleteAction = async (action: PupilBehaviorAction) => {
    const ok = await confirm({
      title: 'Maßnahme löschen?',
      message: `Möchten Sie den Eintrag „${action.stage_title}“ wirklich löschen?`,
      confirmLabel: 'Löschen',
      tone: 'danger',
    });
    if (!ok) return;

    try {
      await deletePupilBehaviorAction(pupilId, action.id);
      toast.success('Eintrag gelöscht.');
      await loadProfile();
      onRefreshParent?.();
    } catch (err: any) {
      toast.error(err.message || 'Fehler beim Löschen des Eintrags');
    }
  };

  const activeHistoryFilterState = useMemo<PupilProfileFilterState>(() => {
    const selectedTag = availableHistoryTags.find((t) => t.id === historyTagId);
    return {
      types: historyTypes,
      startDate: historyStartDate,
      endDate: historyEndDate,
      tagId: historyTagId,
      tagLabel: selectedTag?.label,
      query: historyQuery,
    };
  }, [availableHistoryTags, historyTypes, historyStartDate, historyEndDate, historyTagId, historyQuery]);

  const activeFilterSummary = useMemo(
    () => describePupilHistoryFilter(activeHistoryFilterState),
    [activeHistoryFilterState],
  );

  const handlePrint = () => {
    setShowPrintModal(true);
  };

  const handleExportCsv = () => {
    if (!profile) return;
    downloadPupilProfileCsv({
      profile,
      filteredCards,
      filteredTimeouts,
      filter: activeHistoryFilterState,
    });
    toast.success(
      hasActiveHistoryFilter
        ? `Gefilterter CSV-Export für ${profile.pupil.fullName} (${profile.pupil.className}) gestartet.`
        : `CSV-Export für ${profile.pupil.fullName} (${profile.pupil.className}) gestartet.`,
    );
  };

  if (loading && !profile) {
    return (
      <Dialog
        onClose={onClose}
        labelledBy="pupil-profile-loading-title"
        panelClassName="bg-surface-1 border border-hairline rounded-2xl p-6 text-center text-on-surface-muted"
      >
        <div className="w-8 h-8 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <h2 id="pupil-profile-loading-title" className="text-sm font-semibold">
          Lade Schüler-Verhaltensprofil...
        </h2>
      </Dialog>
    );
  }

  if (!profile) {
    return (
      <Dialog
        onClose={onClose}
        labelledBy="pupil-profile-error-title"
        panelClassName="bg-surface-1 border border-hairline rounded-2xl p-6 max-w-md w-full text-center space-y-4 shadow-xl"
      >
        <div className="w-12 h-12 rounded-2xl bg-critical/15 border border-critical/30 text-critical flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 id="pupil-profile-error-title" className="text-base font-bold text-on-surface">
            Schülerprofil konnte nicht geladen werden
          </h2>
          <p className="text-sm text-on-surface-variant">
            {error || 'Das Schülerprofil konnte nicht geladen werden. Bitte versuchen Sie es erneut.'}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void loadProfile()}
            className="pressable focus-ring px-4 py-2 rounded-xl bg-accent hover:brightness-110 text-on-accent text-sm font-bold transition"
          >
            Erneut versuchen
          </button>
          <button
            type="button"
            onClick={onClose}
            className="pressable focus-ring px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-sm font-semibold transition"
          >
            Schließen
          </button>
        </div>
      </Dialog>
    );
  }

  const { pupil, calculation, stages, cards, timeouts, actions } = profile;
  const grade = calculation.behaviorGrade;

  return (
    <>
    <Dialog
      onClose={onClose}
      labelledBy="pupil-profile-modal-title"
      printIsolated={!showPrintModal}
      backdropClassName={
        showPrintModal
          ? 'print:hidden'
          : 'print:static print:inset-auto print:block print:p-0 print:bg-white print:overflow-visible'
      }
      panelClassName="relative w-full max-w-3xl lg:max-w-4xl bg-surface-0 border border-hairline rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88dvh] print:static print:inset-auto print:max-h-none print:h-auto print:w-full print:max-w-none print:rounded-none print:border-none print:shadow-none print:bg-white print:overflow-visible print:text-black print-paper-on-print"
    >
        {/* Top Header Bar */}
        <div className="shrink-0 bg-surface-1 px-4 sm:px-6 py-3 border-b border-hairline flex flex-wrap items-center justify-between gap-3 print:border-b-2 print:border-black">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/20 text-caution border border-amber-500/30 flex items-center justify-center font-bold text-lg">
              {pupil.fullName.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="pupil-profile-modal-title" className="text-xl font-bold text-on-surface print:text-black">
                  {pupil.fullName}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-surface-2 text-on-surface-variant text-sm font-semibold">
                  Klasse {pupil.className}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-caution border border-amber-500/30 text-sm font-semibold">
                  Rang: {pupil.currentRank}
                </span>
              </div>
              <p className="text-sm text-on-surface-muted print:text-gray-600 mt-0.5">
                Pädagogisches Verhaltensprofil &amp; Stufenpyramide (Österreichisches Schulmodell)
              </p>
            </div>
          </div>

          {/* Action Buttons & Grade Badge */}
          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1.5 rounded-xl font-bold text-sm flex items-center gap-1.5 ${
                grade === 'Sehr gut'
                  ? 'bg-emerald-500/20 text-positive border border-emerald-400/40 ring-1 ring-emerald-400/30'
                  : grade === 'Gut'
                  ? 'bg-sky-500/20 text-info border border-sky-400/40'
                  : grade === 'Zufriedenstellend'
                  ? 'bg-amber-500/20 text-caution border border-amber-400/40'
                  : 'bg-rose-500/20 text-critical border border-rose-400/40 ring-1 ring-rose-400/30'
              }`}
            >
              <Crown className="w-4 h-4" />
              <span>Verhaltensnote: {grade}</span>
            </span>

            <IconButton
              label="CSV exportieren"
              tooltip
              variant="secondary"
              onClick={handleExportCsv}
              className="bg-surface-2 hover:bg-surface-3 text-on-surface-variant hover:text-on-surface border-hairline-strong print:hidden"
            >
              <Download className="w-4 h-4" />
            </IconButton>

            <IconButton
              label="Drucken / PDF"
              tooltip
              variant="secondary"
              onClick={handlePrint}
              className="bg-surface-2 hover:bg-surface-3 text-on-surface-variant hover:text-on-surface border-hairline-strong print:hidden"
            >
              <Printer className="w-4 h-4" />
            </IconButton>

            <IconButton
              label="Schließen"
              tooltip
              variant="secondary"
              onClick={onClose}
              className="bg-surface-2 hover:bg-critical/15 text-on-surface-muted hover:text-critical border-hairline-strong print:hidden"
            >
              <X className="w-5 h-5" />
            </IconButton>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="shrink-0 bg-surface-1/60 px-4 sm:px-6 py-2 border-b border-hairline/80 overflow-x-auto print:hidden">
          <SegmentedTabs<'pyramid' | 'actions' | 'history'>
            mode="tabs"
            variant="custom"
            idPrefix="pupil-profile"
            aria-label="Profilbereiche"
            value={activeTab}
            onChange={setActiveTab}
            className="flex items-center gap-2"
            itemClassName="min-h-[40px] px-4 py-2 rounded-xl text-sm font-bold transition flex items-center gap-2"
            activeItemClassName="bg-accent text-on-accent shadow-md font-bold"
            inactiveItemClassName="text-on-surface-muted hover:text-on-surface hover:bg-surface-2"
            items={[
              {
                value: 'pyramid',
                label: 'Stufenpyramide',
                icon: <Sparkles className="w-4 h-4" aria-hidden="true" />,
              },
              {
                value: 'actions',
                label: `Maßnahmen-Dokumentation (${actions.length})`,
                icon: <FileText className="w-4 h-4" aria-hidden="true" />,
              },
              {
                value: 'history',
                label: `Karten- & Vorfallshistorie (${cards.length + timeouts.length})`,
                icon: <Clock className="w-4 h-4" aria-hidden="true" />,
              },
            ]}
          />
        </div>

        {hasActiveHistoryFilter && (
          <div
            role="status"
            className="shrink-0 bg-amber-500/10 border-b border-amber-500/30 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-2xs text-caution print:hidden"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                <strong>Aktive Historienfilter ({activeFilterSummary}):</strong> CSV-Export und Druck-Dossier enthalten{' '}
                <strong className="tabular">
                  {filteredCards.length + filteredTimeouts.length} von {cards.length + timeouts.length}
                </strong>{' '}
                Historieneinträgen.
              </span>
            </div>
            <button
              type="button"
              onClick={resetHistoryFilters}
              className="inline-flex items-center gap-1 min-h-6 px-2 py-0.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-2xs font-bold text-on-surface transition focus-ring cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Alle anzeigen</span>
            </button>
          </div>
        )}

        {/* Tab Content Container */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6 space-y-6 print:overflow-visible print:p-2">
          {/* TAB 1: STUFENPYRAMIDE */}
          {activeTab === 'pyramid' && (
            <TabPanel
              idPrefix="pupil-profile"
              value="pyramid"
              className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            >
              {/* Left Column: Visual Pyramid */}
              <div className="lg:col-span-8 bg-surface-1/60 border border-hairline/80 rounded-2xl p-4 md:p-6 shadow-inner">
                <BehaviorPyramid
                  stages={stages}
                  calculation={calculation}
                  selectedStageLevel={selectedStage?.level}
                  onSelectStage={(s) => setSelectedStage(s)}
                />
              </div>

              {/* Right Column: Stage Details & Action Recording */}
              <div className="lg:col-span-4 space-y-4">
                {selectedStage ? (
                  <div
                    className={`rounded-2xl border p-5 shadow-lg ${
                      selectedStage.type === 'green'
                        ? 'bg-tint-positive border-emerald-500/35 text-on-surface'
                        : selectedStage.type === 'neutral'
                        ? 'bg-surface-1 border-hairline text-on-surface'
                        : 'bg-tint-critical border-rose-500/35 text-on-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-hairline">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-sm font-bold ${
                            selectedStage.type === 'green'
                              ? 'bg-emerald-500/20 text-positive border border-emerald-400/40'
                              : selectedStage.type === 'neutral'
                              ? 'bg-surface-2 text-on-surface-variant border border-hairline-strong'
                              : 'bg-rose-500/20 text-critical border border-rose-400/40'
                          }`}
                        >
                          {selectedStage.level > 0 ? `+${selectedStage.level}` : selectedStage.level}
                        </span>
                        <h3 className="font-bold text-base text-on-surface">{selectedStage.title}</h3>
                      </div>
                    </div>

                    <div className="space-y-3 text-sm">
                      <div>
                        <span className="text-on-surface-muted font-bold uppercase tracking-wider text-2xs block">
                          Pädagogische Beschreibung:
                        </span>
                        <p className="text-on-surface-variant mt-0.5 leading-relaxed">
                          {selectedStage.description}
                        </p>
                      </div>

                      <div className="p-2.5 rounded-xl bg-surface-0/60 border border-hairline/80 space-y-1">
                        <div className="flex items-center justify-between text-2xs">
                          <span className="text-on-surface-muted">Auslöser / Richtwert:</span>
                          <span className="font-bold text-caution">
                            {selectedStage.thresholdLabel}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-2xs">
                          <span className="text-on-surface-muted">Verhaltensnote:</span>
                          <span className="font-bold text-on-surface">
                            {selectedStage.defaultGrade}
                          </span>
                        </div>
                      </div>

                      {/* Action recording box */}
                      <div className="pt-3 border-t border-hairline space-y-2.5">
                        <BehaviorTagPicker
                          targetType="stage_action"
                          tags={behaviorTags}
                          selectedTagId={actionTagId}
                          onSelectTag={setActionTagId}
                          compact
                        />
                        <FormField
                          label="Maßnahme zu dieser Stufe dokumentieren:"
                          labelClassName="text-on-surface-variant font-bold text-2xs block"
                          className="space-y-2"
                        >
                          <textarea
                            value={actionNotes}
                            onChange={(e) => setActionNotes(e.target.value)}
                            placeholder={`Notiz/Protokoll für „${selectedStage.title}“ (optional)...`}
                            rows={2}
                            className="field w-full px-3 py-2 rounded-xl bg-surface-1 text-sm focus:border-amber-400"
                          />
                        </FormField>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => handleRecordAction(selectedStage)}
                          disabled={submittingAction}
                          className="w-full min-h-[40px] px-3 py-2 rounded-xl gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Maßnahme festhalten</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 rounded-2xl bg-surface-1/40 border border-hairline text-center text-on-surface-muted text-sm">
                    Klicken Sie auf eine Stufe in der Pyramide, um Details und Dokumentationsoptionen anzuzeigen.
                  </div>
                )}

                {/* Quick Info Box: Austrian school context */}
                <div className="p-4 rounded-2xl bg-surface-1/60 border border-hairline text-sm text-on-surface-muted space-y-2">
                  <div className="flex items-center gap-2 font-bold text-on-surface-variant">
                    <Info className="w-4 h-4 text-info" />
                    <span>Österreichisches Schulmodell</span>
                  </div>
                  <p className="text-2xs text-on-surface-muted leading-relaxed">
                    Dieses Stufenmodell verbindet positives Verstärken (Lob, Goodies, Urkunden) mit gestufter Disziplinierung (Zurechtweisung, Mitteilungsheft, Schulleitung, Bildungsdirektion Tirol gem. § 49 SchUG).
                  </p>
                </div>
              </div>
            </TabPanel>
          )}

          {/* TAB 2: MASSNAHMEN DOKUMENTATION */}
          {activeTab === 'actions' && (
            <TabPanel idPrefix="pupil-profile" value="actions" className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-on-surface">
                    Dokumentierte Verhaltensmaßnahmen
                  </h3>
                  <p className="text-sm text-on-surface-muted">
                    Protokoll über getätigte Interventionen, Elterngespräche, Mitteilungshefteinträge und Auszeichnungen.
                  </p>
                </div>
              </div>

              {actions.length === 0 ? (
                <div className="py-12 text-center text-on-surface-muted bg-surface-1/40 rounded-2xl border border-hairline/80">
                  <FileText className="w-10 h-10 text-on-surface-muted mx-auto mb-2" />
                  <p className="font-semibold text-on-surface-muted">Noch keine Maßnahmen dokumentiert</p>
                  <p className="text-sm text-on-surface-muted mt-0.5">
                    Wählen Sie in der Stufenpyramide eine Stufe aus, um eine Maßnahme zu protokollieren.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {actions.map((act) => (
                    <div
                      key={act.id}
                      className={`p-4 rounded-2xl border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                        act.stage_level > 0
                          ? 'bg-tint-positive border-emerald-500/30'
                          : act.stage_level === 0
                          ? 'bg-surface-1 border-hairline'
                          : 'bg-tint-critical border-rose-500/30'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-sm font-bold ${
                              act.stage_level > 0
                                ? 'bg-emerald-500/20 text-positive border border-emerald-400/30'
                                : act.stage_level === 0
                                ? 'bg-surface-2 text-on-surface-variant'
                                : 'bg-rose-500/20 text-critical border border-rose-400/30'
                            }`}
                          >
                            Stufe {act.stage_level > 0 ? `+${act.stage_level}` : act.stage_level}
                          </span>
                          <h4 className="font-bold text-on-surface text-sm">{act.stage_title}</h4>
                          {act.tag_label && (
                            <BehaviorTagBadge label={act.tag_label} targetType="stage_action" />
                          )}
                        </div>

                        {act.notes && (
                          <p className="text-sm text-on-surface-variant pl-1 mt-1 border-l-2 border-hairline-strong italic">
                            &bdquo;{act.notes}&ldquo;
                          </p>
                        )}

                        <div className="flex items-center gap-3 text-2xs text-on-surface-muted pt-1">
                          <span>
                            Erfasst von:{' '}
                            <strong className="text-caution">{act.teacher_short || 'Lehrkraft'}</strong>
                          </span>
                          <span>·</span>
                          <span>
                            Datum:{' '}
                            {new Date(act.action_date).toLocaleDateString('de-AT', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>

                      <IconButton
                        label="Eintrag entfernen"
                        tooltip
                        onClick={() => handleDeleteAction(act)}
                        className="text-on-surface-muted hover:text-critical hover:bg-critical/15 self-end md:self-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}
            </TabPanel>
          )}

          {/* TAB 3: KARTEN- & VORFALLSHISTORIE */}
          {activeTab === 'history' && (
            <TabPanel idPrefix="pupil-profile" value="history" className="space-y-6">
              {/* History Filter Toolbar */}
              <LiveRegion visuallyHidden debounceMs={200} announceOnMount={false}>
                {`${formatCountStatus(filteredCards.length, {
                  singular: 'Verhaltenskarte',
                  plural: 'Verhaltenskarten',
                  zero:
                    hasActiveHistoryFilter && cards.length > 0
                      ? 'Keine Verhaltenskarten für die aktuellen Filter gefunden'
                      : 'Keine Verhaltenskarten erfasst',
                })}. ${formatCountStatus(filteredTimeouts.length, {
                  singular: 'Time-Out-Einsatz',
                  plural: 'Time-Out-Einsätze',
                  zero:
                    hasActiveHistoryFilter && timeouts.length > 0
                      ? 'Keine Time-Outs oder Cool-Downs für die aktuellen Filter gefunden'
                      : 'Keine Time-Outs oder Cool-Downs für diesen Schüler verzeichnet',
                })}.`}
              </LiveRegion>
              <div
                aria-label="Historie filtern"
                className="rounded-2xl bg-surface-1 border border-hairline p-3.5 space-y-3 print:hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Eintragstyp filtern">
                    <button
                      ref={allHistoryTypeBtnRef}
                      type="button"
                      aria-pressed={historyTypes.length === 0}
                      onClick={() => setHistoryTypes([])}
                      className={`px-2.5 py-1 rounded-xl border text-2xs font-bold transition focus-ring cursor-pointer ${
                        historyTypes.length === 0
                          ? 'bg-accent/15 text-accent border-accent/40'
                          : 'bg-surface-0 text-on-surface-muted border-hairline hover:text-on-surface'
                      }`}
                    >
                      Alle
                    </button>
                    {HISTORY_TYPE_OPTIONS.map((opt) => {
                      const active = historyTypes.includes(opt.key);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleHistoryType(opt.key)}
                          className={`px-2.5 py-1 rounded-xl border text-2xs font-bold transition focus-ring cursor-pointer ${
                            active
                              ? opt.activeClass
                              : 'bg-surface-0 text-on-surface-muted border-hairline hover:text-on-surface'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {hasActiveHistoryFilter && (
                    <button
                      type="button"
                      onClick={resetHistoryFilters}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-2xs font-bold text-on-surface-variant hover:text-on-surface transition focus-ring cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Filter zurücksetzen</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <label className="flex flex-col gap-1 text-2xs text-on-surface-muted">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Calendar className="w-3 h-3" aria-hidden="true" />
                      Von
                    </span>
                    <input
                      type="date"
                      aria-label="Von"
                      value={historyStartDate}
                      max={historyEndDate || undefined}
                      onChange={(e) => setHistoryStartDate(e.target.value)}
                      className="field focus-ring px-2.5 py-1.5 text-2xs tabular"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-2xs text-on-surface-muted">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Calendar className="w-3 h-3" aria-hidden="true" />
                      Bis
                    </span>
                    <input
                      type="date"
                      aria-label="Bis"
                      value={historyEndDate}
                      min={historyStartDate || undefined}
                      onChange={(e) => setHistoryEndDate(e.target.value)}
                      className="field focus-ring px-2.5 py-1.5 text-2xs tabular"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-2xs text-on-surface-muted">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Tag className="w-3 h-3" aria-hidden="true" />
                      Verhaltenstag
                    </span>
                    <select
                      aria-label="Verhaltenstag"
                      value={historyTagId}
                      onChange={(e) => setHistoryTagId(e.target.value)}
                      className="field focus-ring px-2.5 py-1.5 text-2xs"
                    >
                      <option value="">Alle Tags</option>
                      {availableHistoryTags.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-2xs text-on-surface-muted">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Search className="w-3 h-3" aria-hidden="true" />
                      Stichwort
                    </span>
                    <input
                      type="text"
                      aria-label="Stichwort"
                      value={historyQuery}
                      onChange={(e) => setHistoryQuery(e.target.value)}
                      placeholder="Notiz, Auftrag, Kürzel..."
                      className="field focus-ring px-2.5 py-1.5 text-2xs"
                    />
                  </label>
                </div>
              </div>
              {/* Cards History */}
              <div className="space-y-3">
                <h3 className="text-base font-bold text-on-surface flex items-center gap-2">
                  <span>Vergebene Verhaltenskarten</span>
                  <span className="text-sm px-2 py-0.5 rounded-full bg-surface-2 text-on-surface-muted font-semibold tabular">
                    {hasActiveHistoryFilter
                      ? `${filteredCards.length} / ${cards.length}`
                      : cards.length}
                  </span>
                </h3>

                {filteredCards.length === 0 ? (
                  <p className="text-sm text-on-surface-muted italic py-2">
                    {hasActiveHistoryFilter && cards.length > 0
                      ? 'Keine Verhaltenskarten für die aktuellen Filter gefunden.'
                      : 'Keine Verhaltenskarten erfasst.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredCards.map((c) => (
                      <div
                        key={c.id}
                        className={`p-3.5 rounded-2xl border text-sm flex flex-col justify-between gap-2 ${
                          c.card_type === 'green'
                            ? 'bg-tint-positive border-emerald-500/30 text-on-surface'
                            : c.card_type === 'yellow'
                            ? 'bg-tint-caution border-amber-500/30 text-on-surface'
                            : c.card_type === 'cooldown'
                            ? 'bg-tint-info border-sky-500/40 text-on-surface'
                            : 'bg-tint-critical border-rose-500/40 text-on-surface'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 font-bold mb-1">
                            <span className="flex items-center gap-1.5">
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  c.card_type === 'green'
                                    ? 'bg-emerald-400'
                                    : c.card_type === 'yellow'
                                    ? 'bg-amber-400'
                                    : c.card_type === 'cooldown'
                                    ? 'bg-sky-400'
                                    : 'bg-rose-400'
                                }`}
                              />
                              {c.card_type === 'green'
                                ? 'Grüne Karte (Lob)'
                                : c.card_type === 'yellow'
                                ? 'Gelbe Karte (Verwarnung)'
                                : c.card_type === 'cooldown'
                                ? 'Cool-Down (kein Rangverlust)'
                                : 'Rote Karte (Rangverlust)'}
                            </span>
                            <span className="text-2xs text-on-surface-muted font-normal">
                              von {c.teacher_short || 'SL'}
                            </span>
                          </div>

                          {c.tag_label && (
                            <div className="mb-1.5">
                              <BehaviorTagBadge label={c.tag_label} targetType={c.card_type} />
                            </div>
                          )}

                          <CardNoteEditor
                            cardId={c.id}
                            cardType={c.card_type}
                            note={c.note}
                            tagId={c.tag_id}
                            behaviorTags={behaviorTags}
                            hasTag={Boolean(c.tag_id || c.tag_label)}
                            canEdit={canEditCardNote(c, currentUser, isKv)}
                            isEditing={editingCardId === c.id}
                            onStartEdit={() => setEditingCardId(c.id)}
                            onCancelEdit={() => setEditingCardId(null)}
                            onSaved={async () => {
                              setEditingCardId(null);
                              await loadProfile();
                              onRefreshParent?.();
                            }}
                            emptyLabel="Ohne Zusatznotiz vergeben"
                          />
                        </div>

                        <div className="text-2xs text-on-surface-muted pt-1 border-t border-hairline">
                          {new Date(c.created_at).toLocaleDateString('de-AT', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })} Uhr
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Time-Out Incidents */}
              <div className="space-y-3 pt-4 border-t border-hairline">
                <h3 className="text-base font-bold text-on-surface flex items-center gap-2">
                  <span>Lernwerkstatt Time-Out Einsätze</span>
                  <span className="text-sm px-2 py-0.5 rounded-full bg-surface-2 text-on-surface-muted font-semibold tabular">
                    {hasActiveHistoryFilter
                      ? `${filteredTimeouts.length} / ${timeouts.length}`
                      : timeouts.length}
                  </span>
                </h3>

                {filteredTimeouts.length === 0 ? (
                  <p className="text-sm text-on-surface-muted italic py-2">
                    {hasActiveHistoryFilter && timeouts.length > 0
                      ? 'Keine Time-Outs oder Cool-Downs für die aktuellen Filter gefunden.'
                      : 'Keine Time-Outs oder Cool-Downs für diesen Schüler verzeichnet.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {filteredTimeouts.map((ti) => (
                      <div
                        key={ti.id}
                        className={`p-4 rounded-2xl border text-sm space-y-2 ${ti.kind === 'cooldown' ? 'bg-tint-info border-sky-500/30' : 'bg-tint-critical border-rose-500/30'}`}
                      >
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-2 py-0.5 rounded-md border text-2xs font-bold ${ti.kind === 'cooldown' ? 'bg-sky-500/20 text-info border-sky-500/40' : 'bg-rose-500/20 text-critical border-rose-500/40'}`}>
                              {ti.kind === 'cooldown' ? 'Cool-Down' : 'Time-Out Einsatz'}
                            </span>
                            {ti.tag_label && (
                              <BehaviorTagBadge
                                label={ti.tag_label}
                                targetType={ti.kind === 'cooldown' ? 'cooldown' : 'timeout'}
                              />
                            )}
                            {ti.retroactive && (
                              <span className="rounded-md bg-surface-3 px-2 py-0.5 text-2xs font-bold text-on-surface">
                                Nachtrag
                              </span>
                            )}
                          </div>
                          <span className="text-on-surface-muted text-2xs">
                            {new Date(ti.sent_at).toLocaleDateString('de-AT')} um{' '}
                            {new Date(ti.sent_at).toLocaleTimeString('de-AT', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            Uhr
                          </span>
                        </div>

                        <div>
                          <strong className="text-on-surface-variant">
                            {ti.kind === 'cooldown' ? 'Notiz:' : 'Arbeitsauftrag:'}
                          </strong>
                          <p className="text-on-surface mt-0.5 italic">
                            &bdquo;{ti.task_assignment}&ldquo;
                          </p>
                        </div>

                        {ti.status === 'resolved' && (ti.resolution_note || ti.resolved_by_short) && (
                          <div className="rounded-xl bg-positive/10 border border-positive/20 px-3 py-2">
                            <strong className="text-positive text-2xs uppercase tracking-wider">
                              Rückmeldung{ti.resolved_by_short ? ` · von ${ti.resolved_by_short}` : ''}:
                            </strong>
                            {ti.resolution_note && (
                              <p className="text-on-surface mt-0.5 selectable">
                                {ti.resolution_note}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between text-2xs text-on-surface-muted pt-1 border-t border-hairline">
                          <span>
                            Geschickt von: <strong className="text-caution">{ti.sent_by_short}</strong>
                          </span>
                          <span
                            className={ti.status === 'resolved' ? 'text-positive' : 'text-caution'}
                          >
                            Status: {ti.status === 'resolved' ? 'Erledigt & zurück in Klasse' : 'Aktiv'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabPanel>
          )}
        </div>
    </Dialog>
    {showPrintModal && (
      <PupilDossierPrintModal
        profile={profile}
        filteredCards={filteredCards}
        filteredTimeouts={filteredTimeouts}
        filter={activeHistoryFilterState}
        onExportCsv={handleExportCsv}
        onClose={() => setShowPrintModal(false)}
      />
    )}
    </>
  );
};
