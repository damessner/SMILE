import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  CircleDot,
  FileText,
  Info,
  Pencil,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  getTimeoutEscalations,
  updateTimeoutEscalation,
  type EscalationContactChannel,
  type EscalationStatus,
} from '../services/api';
import {
  Dialog,
  IconButton,
  SegmentedTabs,
  StatusBanner,
  TabPanel,
  UnsavedDraftBanner,
  useDirtyDismissGuard,
} from './ui';

export interface TimeoutHistoryRow {
  id: string;
  pupilId?: number;
  sentAt?: string;
  sent_at?: string;
  taskAssignment?: string;
  task_assignment?: string;
  status: string;
  resolvedAt?: string | null;
  resolved_at?: string | null;
  sentByShort?: string | null;
  sent_by_short?: string | null;
  sentByName?: string | null;
  sent_by_name?: string | null;
}

export interface EscalationItem {
  id?: string | null;
  pupilId: number;
  pupilName: string;
  classId?: number;
  className: string;
  milestoneCount: number;
  totalTimeouts: number;
  status?: EscalationStatus;
  handledAt?: string | null;
  handledByShort?: string | null;
  handledByName?: string | null;
  notes?: string | null;
  parentContactedAt?: string | null;
  contactChannel?: EscalationContactChannel | null;
  contactAttempts?: number;
  scheduledFor?: string | null;
  completedAt?: string | null;
  reopenedAt?: string | null;
  reopenedByShort?: string | null;
  reopenReason?: string | null;
  updatedAt?: string | null;
  timeoutsHistory?: TimeoutHistoryRow[];
}

interface TimeoutEscalationModalProps {
  onClose: () => void;
  onUpdated?: () => void;
}

type ModalTab = 'open' | 'in_progress' | 'completed';

interface DraftState {
  contactChannel: EscalationContactChannel | '';
  scheduledForLocal: string;
  notes: string;
  reopenReason: string;
}

const CONTACT_CHANNEL_LABELS: Record<EscalationContactChannel, string> = {
  phone: 'Telefon',
  email: 'E-Mail',
  in_person: 'Persönlich',
  other: 'Sonstiges',
};

const VIENNA_TZ = 'Europe/Vienna';

function escalationKey(item: Pick<EscalationItem, 'pupilId' | 'milestoneCount'>): string {
  return `${item.pupilId}-${item.milestoneCount}`;
}

function formatViennaDateTime(raw?: string | null): string {
  if (!raw) return '—';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('de-AT', {
    timeZone: VIENNA_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

function formatViennaDate(raw?: string | null): string {
  if (!raw) return '—';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('de-AT', {
    timeZone: VIENNA_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(parsed);
}

export function isoToViennaDatetimeLocal(raw?: string | null): string {
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '';
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: VIENNA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(parsed);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  if (!year || !month || !day || !hour || !minute) return '';
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 'NaN');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - utcMs;
}

export function datetimeLocalToIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utcGuess);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  // Two-pass offset resolution keeps wall-clock times accurate across CET/CEST transitions.
  const firstOffset = getTimeZoneOffsetMs(utcGuess, VIENNA_TZ);
  const firstCandidate = utcGuess - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(firstCandidate, VIENNA_TZ);
  const resolved = new Date(utcGuess - secondOffset);
  if (Number.isNaN(resolved.getTime())) return null;
  return resolved.toISOString();
}

function getViennaZoneLabel(localValue: string): string {
  const iso = datetimeLocalToIso(localValue);
  const refDate = iso ? new Date(iso) : new Date();
  const tzPart = new Intl.DateTimeFormat('de-AT', {
    timeZone: VIENNA_TZ,
    timeZoneName: 'short',
  })
    .formatToParts(refDate)
    .find((p) => p.type === 'timeZoneName')?.value;
  return `Wien (${tzPart || 'MEZ'})`;
}

function itemToDraft(item: EscalationItem): DraftState {
  return {
    contactChannel: item.contactChannel ?? '',
    scheduledForLocal: isoToViennaDatetimeLocal(item.scheduledFor),
    notes: item.notes ?? '',
    reopenReason: '',
  };
}

function hasServerItemChanged(prev: EscalationItem | undefined, next: EscalationItem): boolean {
  if (!prev) return false;
  if ((prev.updatedAt ?? null) !== (next.updatedAt ?? null)) return true;
  if ((prev.status ?? null) !== (next.status ?? null)) return true;
  if ((prev.contactChannel ?? null) !== (next.contactChannel ?? null)) return true;
  if ((prev.scheduledFor ?? null) !== (next.scheduledFor ?? null)) return true;
  if ((prev.notes ?? null) !== (next.notes ?? null)) return true;
  if ((prev.contactAttempts ?? 0) !== (next.contactAttempts ?? 0)) return true;
  if ((prev.parentContactedAt ?? null) !== (next.parentContactedAt ?? null)) return true;
  if ((prev.completedAt ?? null) !== (next.completedAt ?? null)) return true;
  if ((prev.reopenedAt ?? null) !== (next.reopenedAt ?? null)) return true;
  if ((prev.reopenReason ?? null) !== (next.reopenReason ?? null)) return true;
  return false;
}

function resolveStatus(item: EscalationItem, fallback: EscalationStatus): EscalationStatus {
  return item.status ?? fallback;
}

const LIFECYCLE_STEP_STATUS_LABELS: Record<'done' | 'active' | 'idle', string> = {
  done: 'Abgeschlossen',
  active: 'Aktueller Schritt',
  idle: 'Ausstehend',
};

const LifecycleStepper: React.FC<{ item: EscalationItem; fallbackStatus: EscalationStatus }> = ({
  item,
  fallbackStatus,
}) => {
  const status = resolveStatus(item, fallbackStatus);
  const hasOutreach =
    status === 'contact_pending' ||
    status === 'scheduled' ||
    status === 'completed' ||
    Boolean(item.parentContactedAt) ||
    (item.contactAttempts ?? 0) > 0;
  const hasSchedule = status === 'scheduled' || status === 'completed' || Boolean(item.scheduledFor);
  const isCompleted = status === 'completed';

  const step1State = isCompleted || hasSchedule || hasOutreach ? 'done' : 'active';
  const step2State = isCompleted ? 'done' : hasSchedule || hasOutreach ? 'active' : 'idle';
  const step3State = isCompleted ? 'done' : 'idle';

  const renderStep = (label: string, state: 'done' | 'active' | 'idle') => {
    const colorClass =
      state === 'done'
        ? 'text-positive'
        : state === 'active'
          ? 'text-accent'
          : 'text-on-surface-muted';
    const baseStatusLabel = LIFECYCLE_STEP_STATUS_LABELS[state];
    const statusLabel =
      state === 'done' && label === baseStatusLabel ? 'Erledigt' : baseStatusLabel;
    return (
      <li
        aria-current={state === 'active' ? 'step' : undefined}
        className={`flex items-center gap-1.5 text-2xs font-medium ${colorClass}`}
      >
        {state === 'done' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        ) : state === 'active' ? (
          <CircleDot className="w-4 h-4 shrink-0" aria-hidden="true" />
        ) : (
          <Circle className="w-4 h-4 shrink-0" aria-hidden="true" />
        )}
        <span>{label}</span>
        <span className="sr-only">: {statusLabel}</span>
      </li>
    );
  };

  return (
    <ol
      className="flex items-center gap-2 flex-wrap list-none p-0 m-0"
      aria-label="Eskalationsfortschritt"
    >
      {renderStep('Elternkontakt', step1State)}
      <li aria-hidden="true" className="w-4 h-px bg-hairline-strong hidden sm:block" />
      {renderStep('Nachholtermin', step2State)}
      <li aria-hidden="true" className="w-4 h-px bg-hairline-strong hidden sm:block" />
      {renderStep('Abgeschlossen', step3State)}
    </ol>
  );
};

export const TimeoutEscalationModal: React.FC<TimeoutEscalationModalProps> = ({
  onClose,
  onUpdated,
}) => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState<EscalationItem[]>([]);
  const [handled, setHandled] = useState<EscalationItem[]>([]);
  const [activeTab, setActiveTab] = useState<ModalTab>('open');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [editingCompletedKey, setEditingCompletedKey] = useState<string | null>(null);
  const [reopeningCompletedKey, setReopeningCompletedKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [dirtyKeys, setDirtyKeys] = useState<Record<string, boolean>>({});
  const [staleNoticeKeys, setStaleNoticeKeys] = useState<Record<string, boolean>>({});
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  const dismissGuard = useDirtyDismissGuard({
    isDirty: Object.keys(dirtyKeys).length > 0,
    onClose,
    disabled: submittingKey !== null,
  });

  const hasLoadedRef = useRef(false);
  const dirtyKeysRef = useRef<Record<string, boolean>>({});
  const serverItemsRef = useRef<Record<string, EscalationItem>>({});

  const openItems = useMemo(
    () => pending.filter((item) => resolveStatus(item, 'open') === 'open'),
    [pending],
  );
  const inProgressItems = useMemo(
    () =>
      pending.filter((item) => {
        const st = resolveStatus(item, 'open');
        return st === 'contact_pending' || st === 'scheduled';
      }),
    [pending],
  );

  const mergeFetchedDrafts = useCallback(
    (items: EscalationItem[], clearDirtyKey?: string) => {
      const nextDirty = { ...dirtyKeysRef.current };
      if (clearDirtyKey) {
        delete nextDirty[clearDirtyKey];
        dirtyKeysRef.current = nextDirty;
        setDirtyKeys(nextDirty);
      }

      const prevServerItems = serverItemsRef.current;
      const nextServerItems: Record<string, EscalationItem> = {};
      const nextStaleUpdates: Record<string, boolean> = {};

      for (const item of items) {
        const key = escalationKey(item);
        nextServerItems[key] = item;
        if (nextDirty[key] && hasServerItemChanged(prevServerItems[key], item)) {
          nextStaleUpdates[key] = true;
        }
      }
      serverItemsRef.current = nextServerItems;

      setDrafts((prev) => {
        const next = { ...prev };
        for (const item of items) {
          const key = escalationKey(item);
          if (nextDirty[key] && prev[key]) {
            continue;
          }
          next[key] = itemToDraft(item);
        }
        return next;
      });

      setStaleNoticeKeys((prev) => {
        let changed = false;
        const next = { ...prev };
        if (clearDirtyKey && next[clearDirtyKey]) {
          delete next[clearDirtyKey];
          changed = true;
        }
        for (const item of items) {
          const key = escalationKey(item);
          if (nextStaleUpdates[key]) {
            if (!next[key]) {
              next[key] = true;
              changed = true;
            }
          } else if (!nextDirty[key] && next[key]) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const loadData = useCallback(
    async (options?: { clearDirtyKey?: string }) => {
      const isInitialLoad = !hasLoadedRef.current;
      if (isInitialLoad) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);
      try {
        const res = await getTimeoutEscalations();
        const nextPending: EscalationItem[] = res.pendingEscalations || [];
        const nextHandled: EscalationItem[] = res.handledEscalations || [];
        setPending(nextPending);
        setHandled(nextHandled);
        mergeFetchedDrafts([...nextPending, ...nextHandled], options?.clearDirtyKey);
        hasLoadedRef.current = true;
        setHasLoaded(true);

        setExpandedKeys((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const initial: Record<string, boolean> = {};
          const firstOpen = nextPending.find((item) => resolveStatus(item, 'open') === 'open');
          const firstInProgress = nextPending.find((item) => {
            const st = resolveStatus(item, 'open');
            return st === 'contact_pending' || st === 'scheduled';
          });
          if (firstOpen) initial[escalationKey(firstOpen)] = true;
          if (firstInProgress) initial[escalationKey(firstInProgress)] = true;
          return initial;
        });
      } catch {
        setError(
          'Die Time-Out-Eskalationen konnten nicht geladen werden. Bitte versuchen Sie es erneut.',
        );
      } finally {
        if (isInitialLoad) {
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [mergeFetchedDrafts],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const handleLiveUpdate = () => {
      if (!submittingKey) {
        void loadData();
      }
    };
    window.addEventListener('smile:timeouts-updated', handleLiveUpdate);
    return () => window.removeEventListener('smile:timeouts-updated', handleLiveUpdate);
  }, [loadData, submittingKey]);

  const getDraft = (item: EscalationItem): DraftState => {
    const key = escalationKey(item);
    return drafts[key] ?? itemToDraft(item);
  };

  const updateDraft = (item: EscalationItem, patch: Partial<DraftState>) => {
    const key = escalationKey(item);
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? itemToDraft(item)),
        ...patch,
      },
    }));
    if (!dirtyKeysRef.current[key]) {
      const nextDirty = { ...dirtyKeysRef.current, [key]: true };
      dirtyKeysRef.current = nextDirty;
      setDirtyKeys(nextDirty);
    }
  };

  const applyServerSnapshot = (item: EscalationItem) => {
    const key = escalationKey(item);
    const nextDirty = { ...dirtyKeysRef.current };
    delete nextDirty[key];
    dirtyKeysRef.current = nextDirty;
    setDirtyKeys(nextDirty);
    setDrafts((prev) => ({
      ...prev,
      [key]: itemToDraft(item),
    }));
    setStaleNoticeKeys((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const toggleExpanded = (item: EscalationItem) => {
    const key = escalationKey(item);
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveProgress = async (
    item: EscalationItem,
    options?: { forceCompleted?: boolean; logContactAttempt?: boolean; preserveCompleted?: boolean },
  ) => {
    const key = escalationKey(item);
    const draft = getDraft(item);
    const scheduledIso = datetimeLocalToIso(draft.scheduledForLocal);
    const channel = draft.contactChannel || null;
    const notesText = draft.notes.trim() || null;

    let nextStatus: EscalationStatus;
    if (options?.forceCompleted) {
      nextStatus = 'completed';
    } else if (options?.preserveCompleted) {
      nextStatus = 'completed';
    } else if (scheduledIso) {
      nextStatus = 'scheduled';
    } else {
      nextStatus = 'contact_pending';
    }

    setSubmittingKey(key);
    setError(null);
    try {
      await updateTimeoutEscalation({
        pupilId: item.pupilId,
        milestoneCount: item.milestoneCount,
        status: nextStatus,
        contactChannel: channel,
        logContactAttempt: options?.logContactAttempt,
        scheduledFor: scheduledIso,
        notes:
          notesText ??
          (options?.forceCompleted
            ? 'Eltern verständigt & Nachholtermin am Nachmittag abgeschlossen'
            : null),
      });
      setEditingCompletedKey(null);
      await loadData({ clearDirtyKey: key });
      if (options?.forceCompleted) {
        setActiveTab('completed');
      } else if (!options?.preserveCompleted && activeTab === 'open') {
        setActiveTab('in_progress');
      }
      onUpdated?.();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Fehler beim Speichern der Time-Out-Eskalation.';
      setError(msg);
    } finally {
      setSubmittingKey(null);
    }
  };

  const handleReopen = async (item: EscalationItem) => {
    const key = escalationKey(item);
    const draft = getDraft(item);
    setSubmittingKey(key);
    setError(null);
    try {
      await updateTimeoutEscalation({
        pupilId: item.pupilId,
        milestoneCount: item.milestoneCount,
        status: 'open',
        reopenReason: draft.reopenReason.trim() || null,
      });
      setReopeningCompletedKey(null);
      setEditingCompletedKey(null);
      await loadData({ clearDirtyKey: key });
      setActiveTab('open');
      setExpandedKeys((prev) => ({ ...prev, [key]: true }));
      onUpdated?.();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Fehler beim Wiederöffnen der Time-Out-Eskalation.';
      setError(msg);
    } finally {
      setSubmittingKey(null);
    }
  };

  const renderBackgroundSyncNotice = (item: EscalationItem) => {
    const key = escalationKey(item);
    if (!staleNoticeKeys[key] || !dirtyKeys[key]) return null;
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-accent/10 border border-accent/30 px-4 py-2 text-accent text-sm"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Im Hintergrund aktualisiert – ungespeicherte Eingaben bleiben erhalten.</span>
        </div>
        <button
          type="button"
          onClick={() => applyServerSnapshot(item)}
          className="focus-ring min-h-11 px-3 py-1.5 rounded-lg text-sm font-semibold text-accent hover:bg-accent/15 transition shrink-0"
        >
          Übernehmen
        </button>
      </div>
    );
  };

  const renderActiveCard = (item: EscalationItem) => {
    const key = escalationKey(item);
    const detailsPanelId = `active-escalation-details-${key}`;
    const isExpanded = Boolean(expandedKeys[key]);
    const isSubmitting = submittingKey === key;
    const draft = getDraft(item);
    const history = item.timeoutsHistory ?? [];

    return (
      <section
        key={key}
        className="bg-surface-0 border border-hairline rounded-2xl overflow-hidden transition"
      >
        {/* Card Header Row */}
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-baseline gap-2">
              <h3 className="text-lg font-semibold text-on-surface">{item.pupilName}</h3>
              <span className="text-sm text-on-surface-muted" aria-hidden="true">
                ·
              </span>
              <span className="text-sm text-on-surface-variant">Klasse {item.className}</span>
            </div>
            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-critical/15 text-critical border border-critical/30 text-2xs font-semibold tabular-nums">
              {item.milestoneCount}. Time-Out erreicht
            </span>
          </div>

          <div className="flex items-center gap-4 flex-wrap">
            <LifecycleStepper item={item} fallbackStatus="open" />
            <button
              type="button"
              onClick={() => toggleExpanded(item)}
              aria-expanded={isExpanded}
              aria-controls={detailsPanelId}
              className="focus-ring min-h-11 px-3.5 py-2 rounded-lg border border-hairline-strong text-on-surface hover:bg-surface-2 text-sm font-medium transition"
            >
              {isExpanded ? 'Ausblenden' : 'Bearbeiten'}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div id={detailsPanelId}>
            {/* Reopen info banner if previously reopened */}
            {item.reopenedAt && (
              <div className="px-5 py-2.5 border-t border-hairline bg-accent/10 text-accent text-2xs flex flex-wrap items-center gap-2 tabular-nums">
                <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Wieder geöffnet am {formatViennaDateTime(item.reopenedAt)}
                  {item.reopenedByShort ? ` von ${item.reopenedByShort}` : ''}
                  {item.reopenReason ? ` · Grund: ${item.reopenReason}` : ''}
                </span>
              </div>
            )}

            {/* Incident History */}
            <div className="px-5 py-4 border-t border-hairline">
              <h4 className="text-2xs font-semibold uppercase tracking-wider text-on-surface-muted mb-2.5 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                <span>Protokoll aller bisherigen Time-Outs ({item.totalTimeouts})</span>
              </h4>
              {history.length === 0 ? (
                <p className="text-sm text-on-surface-muted">
                  Keine Time-Out-Einträge im Verlauf gefunden.
                </p>
              ) : (
                <div className="divide-y divide-hairline max-h-52 overflow-y-auto pr-1">
                  {history.map((th) => {
                    const sentIso = th.sentAt ?? th.sent_at;
                    const teacherShort = th.sentByShort ?? th.sent_by_short;
                    const taskText = th.taskAssignment ?? th.task_assignment;
                    return (
                      <div
                        key={th.id}
                        className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
                      >
                        <span className="text-on-surface font-medium tabular-nums shrink-0">
                          {formatViennaDate(sentIso)}
                        </span>
                        <span className="text-on-surface-muted text-2xs shrink-0">
                          von {teacherShort || 'Unbekannt'}
                        </span>
                        <span className="text-on-surface-variant min-w-0 break-words">
                          Auftrag: {taskText || '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Inline Action Form */}
            <div className="px-5 py-4 border-t border-hairline bg-surface-1/50 space-y-4">
              {renderBackgroundSyncNotice(item)}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-3">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor={`contact-channel-${key}`}
                      className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted"
                    >
                      Kontaktkanal
                    </label>
                    <span className="text-2xs text-on-surface-muted tabular-nums">
                      {(item.contactAttempts ?? 0) === 1
                        ? '1 Versuch'
                        : `${item.contactAttempts ?? 0} Versuche`}
                    </span>
                  </div>
                  <select
                    id={`contact-channel-${key}`}
                    value={draft.contactChannel}
                    onChange={(e) =>
                      updateDraft(item, {
                        contactChannel: e.target.value as EscalationContactChannel | '',
                      })
                    }
                    className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface text-sm px-3 py-2"
                  >
                    <option value="">Bitte wählen…</option>
                    <option value="phone">Telefon</option>
                    <option value="email">E-Mail</option>
                    <option value="in_person">Persönlich</option>
                    <option value="other">Sonstiges</option>
                  </select>
                </div>

                <div className="md:col-span-4">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor={`followup-datetime-${key}`}
                      className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted"
                    >
                      Nachholtermin
                    </label>
                    <span className="text-2xs text-on-surface-muted tabular-nums">
                      {getViennaZoneLabel(draft.scheduledForLocal)}
                    </span>
                  </div>
                  <div className="relative flex items-center">
                    <Calendar
                      className="w-4 h-4 text-info absolute left-3 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id={`followup-datetime-${key}`}
                      type="datetime-local"
                      value={draft.scheduledForLocal}
                      onChange={(e) => updateDraft(item, { scheduledForLocal: e.target.value })}
                      className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface text-sm pl-9 pr-3 py-2 tabular-nums"
                    />
                  </div>
                </div>

                <div className="md:col-span-5">
                  <label
                    htmlFor={`escalation-notes-${key}`}
                    className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted mb-1.5"
                  >
                    Notizen
                  </label>
                  <input
                    id={`escalation-notes-${key}`}
                    type="text"
                    value={draft.notes}
                    onChange={(e) => updateDraft(item, { notes: e.target.value })}
                    placeholder="z.B. Mutter erreicht, Nachholtermin vereinbart"
                    className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface placeholder:text-on-surface-muted text-sm px-3 py-2"
                  />
                </div>
              </div>

              {/* Form Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="text-2xs text-on-surface-muted tabular-nums">
                  {item.parentContactedAt
                    ? `Letzter Elternkontakt: ${formatViennaDateTime(item.parentContactedAt)}`
                    : 'Noch kein Elternkontakt protokolliert'}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={isSubmitting || !draft.contactChannel}
                    onClick={() =>
                      void handleSaveProgress(item, {
                        logContactAttempt: true,
                      })
                    }
                    className="focus-ring min-h-11 px-4 py-2 rounded-lg border border-hairline-strong text-on-surface hover:bg-surface-2 text-sm font-medium transition disabled:opacity-50"
                  >
                    + Kontaktversuch
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() =>
                      void handleSaveProgress(item, {
                        logContactAttempt: false,
                      })
                    }
                    className="focus-ring min-h-11 px-4 py-2 rounded-lg border border-hairline-strong text-on-surface hover:bg-surface-2 text-sm font-medium transition disabled:opacity-50"
                  >
                    {isSubmitting ? 'Speichere…' : 'Speichern'}
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleSaveProgress(item, { forceCompleted: true })}
                    className="focus-ring min-h-11 px-4 py-2 rounded-lg bg-positive text-on-accent hover:brightness-110 text-sm font-semibold inline-flex items-center gap-2 transition disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {isSubmitting ? 'Speichere…' : 'Nachholtermin abgeschlossen'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  };

  const renderCompletedCard = (item: EscalationItem) => {
    const key = escalationKey(item);
    const editPanelId = `completed-escalation-edit-${key}`;
    const reopenPanelId = `completed-escalation-reopen-${key}`;
    const isEditing = editingCompletedKey === key;
    const isReopening = reopeningCompletedKey === key;
    const isSubmitting = submittingKey === key;
    const draft = getDraft(item);

    return (
      <section
        key={key}
        className="bg-surface-0 border border-hairline rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-baseline gap-2">
                <h3 className="text-lg font-semibold text-on-surface">{item.pupilName}</h3>
                <span className="text-sm text-on-surface-muted" aria-hidden="true">
                  ·
                </span>
                <span className="text-sm text-on-surface-variant">Klasse {item.className}</span>
              </div>
              <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-positive/15 text-positive border border-positive/30 text-2xs font-semibold tabular-nums">
                {item.milestoneCount}. Time-Out erledigt
              </span>
            </div>

            <LifecycleStepper item={item} fallbackStatus="completed" />
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-sm">
            <div className="space-y-1 text-on-surface-variant">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-on-surface-muted tabular-nums">
                <span>
                  Bearbeitet von{' '}
                  <strong className="text-on-surface">{item.handledByShort || '—'}</strong>
                </span>
                <span>
                  Abgeschlossen:{' '}
                  <strong className="text-on-surface">
                    {formatViennaDateTime(item.completedAt ?? item.handledAt)}
                  </strong>
                </span>
                {item.scheduledFor && (
                  <span>
                    Nachholtermin:{' '}
                    <strong className="text-on-surface">
                      {formatViennaDateTime(item.scheduledFor)}
                    </strong>
                  </span>
                )}
                {item.contactChannel && (
                  <span>
                    Kontakt:{' '}
                    <strong className="text-on-surface">
                      {CONTACT_CHANNEL_LABELS[item.contactChannel]}
                    </strong>
                  </span>
                )}
              </div>
              {item.notes && (
                <p className="text-sm text-on-surface">
                  <span className="text-on-surface-muted">Notiz: </span>
                  {item.notes}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                disabled={isSubmitting}
                aria-expanded={isEditing}
                aria-controls={editPanelId}
                onClick={() => {
                  setReopeningCompletedKey(null);
                  setEditingCompletedKey(isEditing ? null : key);
                }}
                className="focus-ring min-h-11 px-3.5 py-2 rounded-lg border border-hairline-strong text-on-surface hover:bg-surface-2 text-sm font-medium inline-flex items-center gap-1.5 transition"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Bearbeiten</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                aria-expanded={isReopening}
                aria-controls={reopenPanelId}
                onClick={() => {
                  setEditingCompletedKey(null);
                  setReopeningCompletedKey(isReopening ? null : key);
                }}
                className="focus-ring min-h-11 px-3.5 py-2 rounded-lg border border-critical/40 bg-critical/10 text-critical hover:bg-critical/20 text-sm font-medium inline-flex items-center gap-1.5 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Wieder öffnen</span>
              </button>
            </div>
          </div>
        </div>

        {/* Inline Edit Form for Completed Card */}
        {isEditing && (
          <div
            id={editPanelId}
            className="px-5 py-4 border-t border-hairline bg-surface-1/50 space-y-4"
          >
            {renderBackgroundSyncNotice(item)}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-3">
                  <label
                    htmlFor={`edit-channel-${key}`}
                    className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted mb-1.5"
                  >
                    Kontaktkanal
                  </label>
                  <select
                    id={`edit-channel-${key}`}
                    value={draft.contactChannel}
                    onChange={(e) =>
                      updateDraft(item, {
                        contactChannel: e.target.value as EscalationContactChannel | '',
                      })
                    }
                    className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface text-sm px-3 py-2"
                  >
                    <option value="">Bitte wählen…</option>
                    <option value="phone">Telefon</option>
                    <option value="email">E-Mail</option>
                    <option value="in_person">Persönlich</option>
                    <option value="other">Sonstiges</option>
                  </select>
                </div>

                <div className="md:col-span-4">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor={`edit-schedule-${key}`}
                      className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted"
                    >
                      Nachholtermin
                    </label>
                    <span className="text-2xs text-on-surface-muted tabular-nums">
                      {getViennaZoneLabel(draft.scheduledForLocal)}
                    </span>
                  </div>
                  <input
                    id={`edit-schedule-${key}`}
                    type="datetime-local"
                    value={draft.scheduledForLocal}
                    onChange={(e) => updateDraft(item, { scheduledForLocal: e.target.value })}
                    className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface text-sm px-3 py-2 tabular-nums"
                  />
                </div>

                <div className="md:col-span-5">
                  <label
                    htmlFor={`edit-notes-${key}`}
                    className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted mb-1.5"
                  >
                    Notizen
                  </label>
                  <input
                    id={`edit-notes-${key}`}
                    type="text"
                    value={draft.notes}
                    onChange={(e) => updateDraft(item, { notes: e.target.value })}
                    className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface text-sm px-3 py-2"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    applyServerSnapshot(item);
                    setEditingCompletedKey(null);
                  }}
                  className="focus-ring min-h-11 px-4 py-2 rounded-lg border border-hairline-strong text-on-surface-variant hover:text-on-surface hover:bg-surface-2 text-sm font-medium transition"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() =>
                    void handleSaveProgress(item, {
                      preserveCompleted: true,
                      logContactAttempt: false,
                    })
                  }
                  className="focus-ring min-h-11 px-4 py-2 rounded-lg bg-accent text-on-accent hover:brightness-110 text-sm font-semibold transition disabled:opacity-50"
                >
                  {isSubmitting ? 'Speichere…' : 'Änderungen speichern'}
                </button>
              </div>
          </div>
        )}

        {/* Inline Reopen Confirmation */}
        {isReopening && (
          <div
            id={reopenPanelId}
            className="px-5 py-4 border-t border-hairline bg-critical/5 space-y-3"
          >
            <label
              htmlFor={`reopen-reason-${key}`}
              className="block text-2xs font-semibold uppercase tracking-wider text-on-surface-muted"
            >
              Grund für Wiederöffnung (optional)
            </label>
            <input
              id={`reopen-reason-${key}`}
              type="text"
              value={draft.reopenReason}
              onChange={(e) => updateDraft(item, { reopenReason: e.target.value })}
              placeholder="z.B. Nachholtermin unentschuldigt versäumt"
              className="field focus-ring w-full min-h-11 rounded-lg bg-surface-lowest text-on-surface placeholder:text-on-surface-muted text-sm px-3 py-2"
            />
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setReopeningCompletedKey(null)}
                className="focus-ring min-h-11 px-4 py-2 rounded-lg border border-hairline-strong text-on-surface-variant hover:text-on-surface hover:bg-surface-2 text-sm font-medium transition"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleReopen(item)}
                className="focus-ring min-h-11 px-4 py-2 rounded-lg bg-critical text-on-accent hover:brightness-110 text-sm font-semibold inline-flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>{isSubmitting ? 'Öffne…' : 'Jetzt wieder öffnen'}</span>
              </button>
            </div>
          </div>
        )}
      </section>
    );
  };

  return (
    <Dialog
      onClose={dismissGuard.requestClose}
      labelledBy="timeout-escalation-modal-title"
      panelClassName="bg-surface-1 border border-hairline rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
    >
      {/* Top Header + Tabs */}
      <div className="px-6 pt-5 pb-3 border-b border-hairline bg-surface-1 shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-2xs uppercase font-bold tracking-wider text-accent mb-1">
              Schulleitung
            </div>
            <h2
              id="timeout-escalation-modal-title"
              className="text-xl font-semibold text-on-surface flex flex-wrap items-center gap-2"
            >
              <span>Time-Out-Eskalationen &amp; Elternvereinbarungen</span>
              <span className="text-2xs px-2.5 py-0.5 rounded-md bg-critical/15 text-critical border border-critical/30 font-semibold whitespace-nowrap">
                Time-Out-Eskalationen (3., 6., 9. …)
              </span>
            </h2>
          </div>

          <IconButton
            label="Schließen"
            variant="secondary"
            disabled={submittingKey !== null}
            onClick={dismissGuard.requestClose}
            className="min-h-11 min-w-11 text-on-surface-muted hover:text-on-surface bg-surface-2 hover:bg-surface-3 border-transparent"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>

        {/* 3-Tab Lifecycle Bar */}
        <div className="mt-4">
          <SegmentedTabs<ModalTab>
            mode="tabs"
            variant="custom"
            idPrefix="timeout-escalation"
            aria-label="Eskalationslisten"
            value={activeTab}
            onChange={setActiveTab}
            className="flex items-center gap-2"
            itemClassName="min-h-11 px-4 py-2 text-sm font-semibold rounded-xl transition tabular-nums"
            inactiveItemClassName="bg-surface-2 text-on-surface-variant hover:text-on-surface"
            items={[
              {
                value: 'open',
                label: `Offen (${openItems.length})`,
                icon: <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />,
                activeClassName: 'bg-critical text-surface-0 font-bold shadow-sm',
              },
              {
                value: 'in_progress',
                label: `In Bearbeitung (${inProgressItems.length})`,
                icon: <CircleDot className="w-3.5 h-3.5" aria-hidden="true" />,
                activeClassName: 'bg-accent text-on-accent font-bold shadow-sm',
              },
              {
                value: 'completed',
                label: `Erledigt (${handled.length})`,
                icon: <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />,
                activeClassName: 'bg-positive text-on-accent font-bold shadow-sm',
              },
            ]}
          />
        </div>
      </div>

      {/* Error banner when data was already loaded */}
      {error && hasLoaded && (
        <StatusBanner
          tone="error"
          icon={<AlertTriangle className="w-4 h-4" />}
          action={
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading || refreshing}
              className="pressable focus-ring min-h-11 shrink-0 px-3 py-1 rounded-lg bg-critical/20 hover:bg-critical/30 border border-critical/40 text-critical-soft text-2xs font-bold transition disabled:opacity-50"
            >
              Erneut versuchen
            </button>
          }
          className="rounded-none border-x-0 border-t-0 border-b border-critical/30 bg-critical/15 px-6 py-2.5 text-critical-soft shrink-0"
        >
          {error}
        </StatusBanner>
      )}

      {/* Modal Body */}
      <TabPanel
        idPrefix="timeout-escalation"
        value={activeTab}
        className="flex-1 overflow-y-auto p-6 space-y-5 bg-surface-1"
      >
        {loading && !hasLoaded ? (
          <div className="py-16 text-center text-on-surface-muted text-sm">
            Lade Time-Out-Eskalationen...
          </div>
        ) : error && !hasLoaded ? (
          <div
            role="alert"
            className="py-12 px-6 text-center bg-surface-2 rounded-2xl border border-critical/35 space-y-3"
          >
            <div className="w-12 h-12 rounded-2xl bg-critical/15 border border-critical/30 text-critical flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="font-bold text-on-surface text-base">
                Time-Out-Eskalationen konnten nicht geladen werden
              </p>
              <p className="text-sm text-on-surface-variant max-w-md mx-auto">{error}</p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void loadData()}
                className="pressable focus-ring min-h-11 px-4 py-2 rounded-xl bg-accent hover:brightness-110 text-on-accent font-bold text-sm transition"
              >
                Erneut versuchen
              </button>
            </div>
          </div>
        ) : activeTab === 'open' ? (
          openItems.length === 0 ? (
            <div className="py-16 text-center text-on-surface-muted text-sm bg-surface-0/60 rounded-2xl border border-hairline">
              <CheckCircle2 className="w-10 h-10 text-positive mx-auto mb-2 opacity-80" />
              <p className="font-bold text-on-surface text-base">
                Keine offenen Time-Out-Eskalationen!
              </p>
              <p className="text-sm text-on-surface-muted mt-1">
                Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits von der Schulleitung
                bearbeitet.
              </p>
            </div>
          ) : (
            <div className="space-y-4">{openItems.map(renderActiveCard)}</div>
          )
        ) : activeTab === 'in_progress' ? (
          inProgressItems.length === 0 ? (
            <div className="py-16 text-center text-on-surface-muted text-sm bg-surface-0/60 rounded-2xl border border-hairline">
              <p className="font-bold text-on-surface text-base">
                Keine Eskalationen in Bearbeitung
              </p>
              <p className="text-sm text-on-surface-muted mt-1">
                Speichern Sie einen Elternkontakt oder Nachholtermin unter „Offen“, um den Verlauf
                hier weiterzuführen.
              </p>
            </div>
          ) : (
            <div className="space-y-4">{inProgressItems.map(renderActiveCard)}</div>
          )
        ) : handled.length === 0 ? (
          <div className="py-16 text-center text-on-surface-muted text-sm bg-surface-0/60 rounded-2xl border border-hairline">
            Noch keine erledigten Vereinbarungen hinterlegt.
          </div>
        ) : (
          <div className="space-y-3">{handled.map(renderCompletedCard)}</div>
        )}
      </TabPanel>

      {dismissGuard.confirmingDiscard && (
        <div className="shrink-0 border-t border-hairline bg-surface-1 px-6 py-3">
          <UnsavedDraftBanner
            title="Ungespeicherte Änderungen verwerfen?"
            onCancel={dismissGuard.cancelDiscard}
            onDiscard={dismissGuard.confirmDiscard}
            disabled={submittingKey !== null}
          />
        </div>
      )}

      {/* Footer */}
      <div className="px-6 py-3.5 border-t border-hairline bg-surface-1 flex items-center justify-between gap-4 shrink-0">
        <span className="text-2xs text-on-surface-muted hidden sm:inline">
          Time-Out-Eskalation wird automatisch beim 3., 6., 9., 12. Time-Out ausgelöst
        </span>
        <button
          type="button"
          disabled={submittingKey !== null}
          onClick={dismissGuard.requestClose}
          className="focus-ring min-h-11 px-4 py-2 rounded-lg border border-hairline-strong text-on-surface hover:bg-surface-2 text-sm font-medium transition ml-auto disabled:opacity-50"
        >
          Schließen
        </button>
      </div>
    </Dialog>
  );
};
