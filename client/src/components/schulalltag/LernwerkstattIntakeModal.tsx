import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  Check,
  Footprints,
  Loader2,
  ShieldAlert,
  Snowflake,
  TriangleAlert,
  UserCheck,
  X,
} from 'lucide-react';
import type { BehaviorTag, User } from '../../types';
import {
  ApiError,
  getPupilDayTimeouts,
  getTimeoutIntakeContext,
  sendToCooldown,
  sendToTimeout,
  type SameDayTimeoutIncident,
  type TimeoutIntakeContext,
  type TimeoutIntakePupil,
} from '../../services/api';
import { isBrowserOffline, isOfflineOrNetworkError } from '../../services/networkErrors';
import { BehaviorTagPicker } from '../BehaviorTagPicker';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import { Dialog, FormField, SearchInput } from '../ui';
import { formatSameDayIncidentsPrompt, localDateKey } from './dateHelpers';

export interface LernwerkstattIntakeModalProps {
  currentUser: User;
  behaviorTags: BehaviorTag[];
  canManageTags?: boolean;
  onManageTags?: () => void;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}

export const LernwerkstattIntakeModal: React.FC<LernwerkstattIntakeModalProps> = ({
  currentUser,
  behaviorTags,
  canManageTags = false,
  onManageTags,
  onClose,
  onCreated,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const searchRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [context, setContext] = useState<TimeoutIntakeContext | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPupil, setSelectedPupil] = useState<TimeoutIntakePupil | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<number>(1);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number | ''>('');
  const [teacherManuallyEdited, setTeacherManuallyEdited] = useState(false);

  const [kind, setKind] = useState<'timeout' | 'cooldown'>('timeout');
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [taskAssignment, setTaskAssignment] = useState('');
  const [arrivedImmediately, setArrivedImmediately] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [sameDayIncidents, setSameDayIncidents] = useState<SameDayTimeoutIncident[]>([]);
  const [checkingSameDay, setCheckingSameDay] = useState(false);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getTimeoutIntakeContext();
      setContext(data);
      setSelectedPeriod(data.period || 1);
      if (currentUser.teacherId) {
        setSelectedTeacherId(currentUser.teacherId);
      } else if (data.teachers[0]) {
        setSelectedTeacherId(data.teachers[0].id);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Lernwerkstatt-Kontext konnte nicht geladen werden.';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [currentUser.teacherId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const filteredPupils = useMemo(() => {
    if (!context) return [];
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return context.pupils.slice(0, 24);
    const terms = needle.split(/\s+/).filter(Boolean);
    return context.pupils
      .filter((p) => {
        const haystack = `${p.fullName} ${p.className}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .slice(0, 24);
  }, [context, searchQuery]);

  const matchingLesson = useMemo(() => {
    if (!context || !selectedPupil) return null;
    return (
      context.dayLessons.find(
        (lesson) => lesson.classId === selectedPupil.classId && lesson.period === selectedPeriod,
      ) ?? null
    );
  }, [context, selectedPupil, selectedPeriod]);

  // Suggest teacher from timetable whenever pupil/period changes (unless the supervisor
  // explicitly picked another teacher for this entry).
  useEffect(() => {
    if (!context || !selectedPupil || teacherManuallyEdited) return;
    if (matchingLesson && context.teachers.some((t) => t.id === matchingLesson.teacherId)) {
      setSelectedTeacherId(matchingLesson.teacherId);
      return;
    }
    if (currentUser.teacherId && context.teachers.some((t) => t.id === currentUser.teacherId)) {
      setSelectedTeacherId(currentUser.teacherId);
    } else if (context.teachers[0]) {
      setSelectedTeacherId(context.teachers[0].id);
    }
  }, [context, selectedPupil, matchingLesson, teacherManuallyEdited, currentUser.teacherId]);

  // Check if selected pupil already has a Time-Out reported today
  useEffect(() => {
    if (!selectedPupil || kind !== 'timeout' || isBrowserOffline()) {
      setSameDayIncidents([]);
      return;
    }
    let cancelled = false;
    setCheckingSameDay(true);
    const dateKey = context?.date ?? localDateKey();
    void getPupilDayTimeouts(selectedPupil.id, dateKey)
      .then((res) => {
        if (!cancelled) setSameDayIncidents(res.incidents ?? []);
      })
      .catch(() => {
        if (!cancelled) setSameDayIncidents([]);
      })
      .finally(() => {
        if (!cancelled) setCheckingSameDay(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPupil, kind, context?.date]);

  const handleSelectPupil = (pupil: TimeoutIntakePupil) => {
    setSelectedPupil(pupil);
    setTeacherManuallyEdited(false);
  };

  const handleSubmit = async () => {
    if (!selectedPupil || !selectedTeacherId) return;
    const isCooldown = kind === 'cooldown';
    const cleanTask = taskAssignment.trim();

    if (!isCooldown && !cleanTask && !selectedTagId) {
      toast.error('Bitte wählen Sie einen Verhaltenstag oder geben Sie einen Arbeitsauftrag ein.');
      return;
    }

    if (context && !context.canSelectSender) {
      toast.error('Im Ansichtsmodus können keine Einträge gespeichert werden.');
      return;
    }

    if (isBrowserOffline()) {
      toast.error('Keine Internetverbindung. Bitte prüfen Sie Ihre Verbindung.');
      return;
    }

    const sendTeacherId = Number(selectedTeacherId);
    if (!Number.isSafeInteger(sendTeacherId) || sendTeacherId <= 0) {
      toast.error('Bitte eine gültige Lehrkraft auswählen.');
      return;
    }

    if (!isCooldown && sameDayIncidents.length > 0) {
      const prompt = formatSameDayIncidentsPrompt(
        selectedPupil.fullName,
        context?.date ?? localDateKey(),
        sameDayIncidents,
      );
      const recordAdditional = await confirm({
        title: prompt.title,
        message: prompt.message,
        confirmLabel: 'Nein, weiterer Vorfall — neu eintragen',
        cancelLabel: 'Ja, derselbe Vorfall (abbrechen)',
      });
      if (!recordAdditional) return;
    }

    setSubmitting(true);
    try {
      if (isCooldown) {
        await sendToCooldown(
          selectedPupil.id,
          selectedPupil.classId,
          cleanTask || undefined,
          selectedTagId ?? undefined,
          { sentByTeacherId: sendTeacherId, arrived: arrivedImmediately },
        );
      } else {
        await sendToTimeout(
          selectedPupil.id,
          selectedPupil.classId,
          cleanTask,
          undefined,
          selectedTagId ?? undefined,
          {
            sentByTeacherId: sendTeacherId,
            arrived: arrivedImmediately,
            confirmDuplicateDay: sameDayIncidents.length > 0,
          },
        );
      }
      toast.success(
        `${selectedPupil.fullName} (${selectedPupil.className}) in der Lernwerkstatt als ${isCooldown ? 'Cool-Down' : 'Time-Out'} eingetragen.`,
      );
      await onCreated();
      onClose();
    } catch (err) {
      if (isOfflineOrNetworkError(err)) {
        toast.error('Server derzeit nicht erreichbar.');
        return;
      }
      if (err instanceof ApiError && err.code === 'TIMEOUT_SAME_DAY_EXISTS') {
        const incidents = Array.isArray(err.details.existingIncidents)
          ? (err.details.existingIncidents as SameDayTimeoutIncident[])
          : sameDayIncidents;
        setSameDayIncidents(incidents);
        toast.error(err.message);
        return;
      }
      toast.error(err instanceof Error ? err.message : 'Eintrag konnte nicht gespeichert werden.');
    } finally {
      setSubmitting(false);
    }
  };

  const isCooldown = kind === 'cooldown';
  const canSubmit =
    Boolean(selectedPupil) &&
    Boolean(selectedTeacherId) &&
    Boolean(context?.canSelectSender ?? true) &&
    (isCooldown || taskAssignment.trim().length > 0 || Boolean(selectedTagId)) &&
    !submitting;

  return (
    <Dialog
      onClose={onClose}
      labelledBy="lw-intake-title"
      align="sheet"
      initialFocusRef={searchRef}
      panelClassName="bg-surface-1 border border-hairline-strong w-full max-w-xl rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="lw-intake-title" className="text-lg font-extrabold text-on-surface">
            Schüler*in in Lernwerkstatt eintragen
          </h2>
          <p className="text-sm text-on-surface-variant mt-0.5">
            Schüler*in suchen – Klasse und Lehrkraft laut aktueller Stunde werden automatisch
            vorgeschlagen.
          </p>
        </div>
        <button
          type="button"
          aria-label="Schließen"
          onClick={onClose}
          className="focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-surface-2 text-on-surface-variant hover:text-on-surface transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-sm text-on-surface-variant">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Schülerliste &amp; Stundenplan werden geladen...</span>
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-2xl bg-critical/10 border border-critical/35 p-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
            <p className="text-sm text-critical-soft font-medium">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadContext()}
            className="focus-ring shrink-0 px-3 py-2 rounded-xl bg-surface-2 text-xs font-bold text-on-surface"
          >
            Erneut laden
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Step 1: Search & pick pupil */}
          {!selectedPupil ? (
            <div className="space-y-2.5">
              <FormField label="Schüler*in suchen" className="">
                <SearchInput
                  ref={searchRef}
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder="Name oder Klasse eingeben (z. B. Lukas, 3a)..."
                  aria-label="Schüler*in suchen"
                  inputClassName="field focus-ring min-h-[44px] w-full pl-9 pr-9 rounded-xl bg-surface-0 text-sm text-on-surface placeholder:text-on-surface-muted"
                  iconClassName="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
              </FormField>

              <div
                role="listbox"
                aria-label="Gefundene Schüler*innen"
                className="max-h-56 overflow-y-auto rounded-2xl border border-hairline bg-surface-0/70 divide-y divide-hairline"
              >
                {filteredPupils.length === 0 ? (
                  <p className="p-4 text-sm text-on-surface-muted text-center">
                    Keine passenden Schüler*innen gefunden.
                  </p>
                ) : (
                  filteredPupils.map((pupil) => (
                    <button
                      key={pupil.id}
                      type="button"
                      onClick={() => handleSelectPupil(pupil)}
                      className="focus-ring w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-2 transition"
                    >
                      <span className="text-sm font-semibold text-on-surface truncate">
                        {pupil.fullName}
                      </span>
                      <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-surface-2 border border-hairline text-xs font-bold text-on-surface-variant">
                        Klasse {pupil.className}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Selected pupil badge */}
              <div className="rounded-2xl bg-surface-0/80 border border-hairline-strong px-3.5 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-on-surface truncate">
                      {selectedPupil.fullName}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-surface-2 border border-hairline text-xs font-bold text-on-surface">
                      Klasse {selectedPupil.className}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPupil(null);
                    setTeacherManuallyEdited(false);
                  }}
                  className="focus-ring shrink-0 px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-xs font-bold text-on-surface-variant hover:text-on-surface transition"
                >
                  Ändern
                </button>
              </div>

              {/* Same-day existing Time-Out notice */}
              {!isCooldown && (checkingSameDay || sameDayIncidents.length > 0) && (
                <div className="rounded-2xl border border-caution-dim/45 bg-caution-dim/10 p-3 flex items-start gap-2.5 text-sm">
                  <TriangleAlert
                    className="w-4 h-4 text-caution shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    {checkingSameDay ? (
                      <p className="text-xs text-on-surface-variant">Prüfe heutige Meldungen...</p>
                    ) : (
                      <>
                        <p className="font-bold text-caution text-xs">
                          Heute bereits {sameDayIncidents.length}× für Time-Out gemeldet
                        </p>
                        <p className="text-xs text-on-surface-variant">
                          {
                            formatSameDayIncidentsPrompt(
                              selectedPupil.fullName,
                              context?.date ?? localDateKey(),
                              sameDayIncidents,
                            ).summaryLine
                          }
                        </p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Period & Teacher Attribution */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <FormField label="Stunde (Vorschlag)" className="">
                  <select
                    aria-label="Stunde (Vorschlag)"
                    value={selectedPeriod}
                    onChange={(e) => {
                      setSelectedPeriod(Number(e.target.value));
                      setTeacherManuallyEdited(false);
                    }}
                    className="field focus-ring min-h-[44px] w-full rounded-xl bg-surface-0 px-3 text-sm text-on-surface"
                  >
                    {Array.from({ length: 10 }, (_, idx) => idx + 1).map((p) => (
                      <option key={p} value={p}>
                        {p}. Stunde
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Sendende Lehrkraft" className="sm:col-span-2">
                  <select
                    aria-label="Sendende Lehrkraft"
                    value={selectedTeacherId}
                    onChange={(e) => {
                      setSelectedTeacherId(e.target.value ? Number(e.target.value) : '');
                      setTeacherManuallyEdited(true);
                    }}
                    className="field focus-ring min-h-[44px] w-full rounded-xl bg-surface-0 px-3 text-sm text-on-surface"
                  >
                    <option value="">Lehrkraft wählen...</option>
                    {context?.teachers.map((teacher) => (
                      <option key={teacher.id} value={teacher.id}>
                        {teacher.shortName} — {teacher.fullName}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>

              {/* Timetable suggestion hint */}
              <div className="flex items-center gap-2 text-xs text-on-surface-variant bg-surface-0/50 border border-hairline rounded-xl px-3 py-2">
                <BookOpenCheck className="w-4 h-4 text-info shrink-0" aria-hidden="true" />
                {matchingLesson ? (
                  <span>
                    Stundenplan ({selectedPeriod}. Std):{' '}
                    <strong className="text-on-surface">{matchingLesson.teacherShort}</strong> ·{' '}
                    {matchingLesson.subjectName || matchingLesson.subjectCode}
                    {matchingLesson.room ? ` (${matchingLesson.room})` : ''}
                    {teacherManuallyEdited
                      ? ' — manuell angepasst'
                      : ' — automatisch vorgeschlagen'}
                  </span>
                ) : (
                  <span>
                    Kein Stundenplan-Eintrag für Klasse {selectedPupil.className} in der{' '}
                    {selectedPeriod}. Stunde gefunden. Lehrkraft bei Bedarf anpassen.
                  </span>
                )}
              </div>

              {/* Time-Out vs Cool-Down switch */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={kind === 'timeout'}
                  onClick={() => {
                    setKind('timeout');
                    setSelectedTagId(null);
                  }}
                  className={`pressable focus-ring min-h-[44px] rounded-xl border px-3 py-2 flex items-center justify-center gap-2 text-sm font-bold transition ${
                    kind === 'timeout'
                      ? 'bg-caution-dim/20 border-caution text-caution shadow-sm'
                      : 'bg-surface-0 border-hairline text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  <span>Time-Out</span>
                </button>
                <button
                  type="button"
                  aria-pressed={kind === 'cooldown'}
                  onClick={() => {
                    setKind('cooldown');
                    setSelectedTagId(null);
                  }}
                  className={`pressable focus-ring min-h-[44px] rounded-xl border px-3 py-2 flex items-center justify-center gap-2 text-sm font-bold transition ${
                    kind === 'cooldown'
                      ? 'bg-info/15 border-info text-info shadow-sm'
                      : 'bg-surface-0 border-hairline text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <Snowflake className="w-4 h-4" aria-hidden="true" />
                  <span>Cool-Down</span>
                </button>
              </div>

              <BehaviorTagPicker
                targetType={kind}
                tags={behaviorTags}
                selectedTagId={selectedTagId}
                onSelectTag={setSelectedTagId}
                canManage={canManageTags}
                onManageTags={onManageTags}
                compact
              />

              <FormField
                label={
                  isCooldown
                    ? 'Grund / Notiz (optional)'
                    : selectedTagId
                      ? 'Arbeitsauftrag / Zusatznotiz (optional bei gewähltem Tag)'
                      : 'Grund / Arbeitsauftrag (erforderlich)'
                }
                required={!isCooldown && !selectedTagId}
                className=""
              >
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={taskAssignment}
                  onChange={(e) => setTaskAssignment(e.target.value)}
                  placeholder={
                    isCooldown
                      ? 'z. B. Kurze Beruhigungspause...'
                      : 'z. B. Arbeitsblatt S. 18 erledigen...'
                  }
                  className="field focus-ring w-full p-3 rounded-2xl bg-surface-0 text-sm text-on-surface placeholder:text-on-surface-muted resize-none"
                />
              </FormField>

              {/* Immediate Arrival Toggle */}
              <div className="rounded-2xl border border-hairline bg-surface-0/60 p-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer min-h-[44px]">
                  <span className="flex items-center gap-2.5 text-sm font-semibold text-on-surface">
                    {arrivedImmediately ? (
                      <UserCheck className="w-4 h-4 text-positive shrink-0" aria-hidden="true" />
                    ) : (
                      <Footprints className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {arrivedImmediately
                        ? 'Direkt als „Im Raum“ einchecken'
                        : 'Als „Unterwegs“ eintragen'}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={arrivedImmediately}
                    onChange={(e) => setArrivedImmediately(e.target.checked)}
                    className="h-5 w-5 accent-emerald-500"
                  />
                </label>
              </div>
            </>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-hairline">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="focus-ring min-h-[44px] px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              className={`focus-ring min-h-[44px] px-5 py-2 rounded-xl font-bold text-sm transition shadow-sm inline-flex items-center gap-2 disabled:opacity-40 ${
                isCooldown
                  ? 'bg-info hover:brightness-110 text-surface-lowest'
                  : 'bg-caution-dim hover:brightness-110 text-surface-lowest'
              }`}
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {submitting
                  ? 'Speichere...'
                  : arrivedImmediately
                    ? 'Im Raum eintragen'
                    : 'Als unterwegs eintragen'}
              </span>
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
};
