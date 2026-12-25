import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Lock, RefreshCw, X } from 'lucide-react';
import { useDialogA11y } from '../../components/ui';
import {
  getClassCards,
  type EscalationStatus,
  type TimeoutEscalationsResponse,
  type YellowCardAlert,
} from '../../services/api';
import type { PupilWithData, SchoolClass } from '../../types';
import type { BehaviorCardItem, TimeoutItem } from '../hooks/useBehaviorData';

export interface KvDigestDrawerProps {
  isOpen: boolean;
  currentClass: SchoolClass | null;
  pupils: PupilWithData[];
  yellowAlerts: YellowCardAlert[];
  escalations: TimeoutEscalationsResponse | null;
  initialCards?: BehaviorCardItem[];
  classTimeouts?: TimeoutItem[];
  onClose: () => void;
  onJumpToPupil: (pupilId: number, pupilName: string, classId?: number) => void;
}

type DateRangeFilter = 'today' | '7d';
type CardTypeFilter = 'all' | 'yellow' | 'red' | 'timeout';

const EMPTY_CARDS: BehaviorCardItem[] = [];
const EMPTY_TIMEOUTS: TimeoutItem[] = [];

function formatEscalationStatus(status?: EscalationStatus): string {
  switch (status) {
    case 'completed':
      return 'Erledigt';
    case 'contact_pending':
    case 'scheduled':
      return 'In Bearbeitung';
    default:
      return 'Offen';
  }
}

function formatCardTimestamp(iso: string, range: DateRangeFilter): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (range === 'today') {
    return date.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getCardPresentation(cardType: BehaviorCardItem['card_type'], isTimeout: boolean): {
  label: string;
  pillClass: string;
  accentBorderClass: string;
} {
  if (isTimeout) {
    return {
      label: 'Time-Out',
      pillClass: 'bg-critical/20 text-critical-soft',
      accentBorderClass: 'border-l-critical',
    };
  }
  switch (cardType) {
    case 'green':
      return {
        label: 'Grüne Karte',
        pillClass: 'bg-positive/15 text-positive',
        accentBorderClass: 'border-l-positive',
      };
    case 'yellow':
      return {
        label: 'Gelbe Karte',
        pillClass: 'bg-accent/15 text-accent',
        accentBorderClass: 'border-l-accent',
      };
    case 'red':
      return {
        label: 'Rote Karte',
        pillClass: 'bg-critical/20 text-critical-soft',
        accentBorderClass: 'border-l-critical',
      };
    case 'cooldown':
      return {
        label: 'Cool-Down',
        pillClass: 'bg-info/15 text-info',
        accentBorderClass: 'border-l-info',
      };
  }
}

/**
 * Right-hand slide-over KV daily digest drawer for homeroom teachers.
 * Consolidates active yellow-card warnings, read-only timeout escalation status,
 * and a filterable chronological behavior card feed from GET /api/cards/class/:classId.
 */
export function KvDigestDrawer({
  isOpen,
  currentClass,
  pupils,
  yellowAlerts,
  escalations,
  initialCards = EMPTY_CARDS,
  classTimeouts = EMPTY_TIMEOUTS,
  onClose,
  onJumpToPupil,
}: KvDigestDrawerProps) {
  const { dialogRef, handleKeyDown } = useDialogA11y({
    onClose,
    labelledBy: 'kv-digest-drawer-title',
    open: isOpen,
  });

  const [dateRange, setDateRange] = useState<DateRangeFilter>('today');
  const [cardFilter, setCardFilter] = useState<CardTypeFilter>('all');
  const [cards, setCards] = useState<BehaviorCardItem[]>(initialCards);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const classId = currentClass?.id ?? null;

  useEffect(() => {
    setCards(initialCards);
  }, [initialCards, classId]);

  useEffect(() => {
    if (!isOpen || !classId) return;
    let cancelled = false;
    setLoadingFeed(true);
    setFeedError(null);

    getClassCards(classId)
      .then((res) => {
        if (cancelled) return;
        setCards(Array.isArray(res) ? (res as BehaviorCardItem[]) : []);
      })
      .catch((error) => {
        if (cancelled) return;
        setFeedError(
          error instanceof Error ? error.message : 'Klassen-Feed konnte nicht geladen werden.',
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingFeed(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, classId]);

  const pupilNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of pupils) {
      map.set(p.id, p.fullName);
    }
    return map;
  }, [pupils]);

  const timeoutRedCardIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of classTimeouts) {
      if (t.kind !== 'cooldown' && t.red_card_id) {
        set.add(t.red_card_id);
      }
    }
    return set;
  }, [classTimeouts]);

  const classYellowAlerts = useMemo(() => {
    if (!currentClass) return [];
    return yellowAlerts.filter(
      (alert) => alert.class_id === currentClass.id || alert.class_name === currentClass.name,
    );
  }, [yellowAlerts, currentClass]);

  const classEscalations = useMemo(() => {
    if (!currentClass || !escalations) return [];
    const combined = [
      ...(escalations.pendingEscalations ?? []),
      ...(escalations.handledEscalations ?? []),
    ];
    return combined.filter(
      (item) =>
        ('classId' in item && item.classId === currentClass.id) ||
        item.className === currentClass.name,
    );
  }, [escalations, currentClass]);

  const filteredFeed = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const cutoff = dateRange === 'today' ? startOfToday : sevenDaysAgo;

    return [...cards]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .filter((card) => {
        const ts = new Date(card.created_at).getTime();
        if (Number.isNaN(ts) || ts < cutoff) return false;
        const isTimeout = timeoutRedCardIds.has(card.id);
        if (cardFilter === 'all') return true;
        if (cardFilter === 'yellow') return card.card_type === 'yellow';
        if (cardFilter === 'red') return card.card_type === 'red' && !isTimeout;
        if (cardFilter === 'timeout') return isTimeout || card.card_type === 'cooldown';
        return true;
      });
  }, [cards, dateRange, cardFilter, timeoutRedCardIds]);

  if (!isOpen || !currentClass) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="absolute inset-0 scrim cursor-default"
        onClick={onClose}
      />
      <aside
        ref={dialogRef as React.RefObject<HTMLElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kv-digest-drawer-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="relative z-10 w-full sm:w-[520px] h-full bg-surface-1 border-l border-hairline sm:rounded-l-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-3 bg-surface-2/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <ClipboardList className="w-5 h-5 text-accent shrink-0" aria-hidden="true" />
            <h2
              id="kv-digest-drawer-title"
              className="text-lg font-bold text-on-surface truncate"
            >
              KV-Übersicht · Klasse {currentClass.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="KV-Übersicht schließen"
            className="focus-ring w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-2 hover:text-on-surface transition shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Section 1: Gelbe-Karten-Warnungen */}
          <section aria-labelledby="kv-section-yellow-alerts">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3
                id="kv-section-yellow-alerts"
                className="text-sm font-semibold text-on-surface"
              >
                Gelbe-Karten-Warnungen
              </h3>
              <span className="text-2xs font-semibold text-accent tabular-nums">
                {classYellowAlerts.length} aktiv
              </span>
            </div>
            {classYellowAlerts.length === 0 ? (
              <p className="text-xs text-on-surface-variant bg-surface-2/50 border border-hairline rounded-xl px-3.5 py-2.5">
                Keine aktiven Gelbe-Karten-Warnungen in Klasse {currentClass.name}.
              </p>
            ) : (
              <div className="space-y-2">
                {classYellowAlerts.map((alert) => (
                  <div
                    key={`${alert.pupil_id}-${alert.class_name}`}
                    className="px-3.5 py-2.5 rounded-xl bg-surface-2 border border-accent/40 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full bg-accent shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-sm font-medium text-on-surface truncate tabular-nums">
                        {alert.pupil_name}: {alert.yellow_count} Gelbe Karten
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToPupil(alert.pupil_id, alert.pupil_name, currentClass.id)
                      }
                      className="pressable focus-ring px-2.5 py-1 rounded-lg bg-surface-1 hover:bg-surface-bright text-accent text-2xs font-semibold border border-hairline transition shrink-0"
                    >
                      Zum Schüler
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section 2: Time-Out-Eskalationen (Schreibgeschützt) */}
          <section aria-labelledby="kv-section-escalations">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3
                id="kv-section-escalations"
                className="text-sm font-semibold text-on-surface"
              >
                Time-Out-Eskalationen (Schreibgeschützt)
              </h3>
            </div>
            {classEscalations.length === 0 ? (
              <p className="text-xs text-on-surface-variant bg-surface-2/50 border border-hairline rounded-xl px-3.5 py-2.5">
                Keine Time-Out-Eskalationen in Klasse {currentClass.name}.
              </p>
            ) : (
              <div className="space-y-2">
                {classEscalations.map((item) => {
                  const statusLabel = formatEscalationStatus(item.status);
                  const leaderInfo = item.handledByShort
                    ? ` (SL: ${item.handledByShort})`
                    : item.handledByName
                      ? ` (SL: ${item.handledByName})`
                      : '';

                  return (
                    <div
                      key={`${item.pupilId}-${item.milestoneCount}`}
                      className="px-3.5 py-2.5 rounded-xl bg-surface-2 border border-hairline flex items-center gap-2.5"
                    >
                      <Lock
                        className="w-4 h-4 text-on-surface-variant shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-sm text-on-surface-variant tabular-nums">
                        <strong className="font-semibold text-on-surface">{item.pupilName}</strong>
                        {' · '}
                        {item.milestoneCount}. Time-Out · {statusLabel}
                        {leaderInfo}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 3: Chronologischer Klassen-Feed */}
          <section aria-labelledby="kv-section-feed">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3 id="kv-section-feed" className="text-sm font-semibold text-on-surface">
                Chronologischer Klassen-Feed
              </h3>
              <div
                role="group"
                aria-label="Zeitraum filtern"
                className="inline-flex rounded-lg bg-surface-2 p-0.5 border border-hairline"
              >
                <button
                  type="button"
                  aria-pressed={dateRange === 'today'}
                  onClick={() => setDateRange('today')}
                  className={`focus-ring px-2.5 py-1 rounded-md text-2xs font-semibold transition ${
                    dateRange === 'today'
                      ? 'bg-surface-bright text-on-surface shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Heute
                </button>
                <button
                  type="button"
                  aria-pressed={dateRange === '7d'}
                  onClick={() => setDateRange('7d')}
                  className={`focus-ring px-2.5 py-1 rounded-md text-2xs font-semibold transition ${
                    dateRange === '7d'
                      ? 'bg-surface-bright text-on-surface shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  7 Tage
                </button>
              </div>
            </div>

            {/* Card Type Filter Chips */}
            <div
              role="group"
              aria-label="Kartentyp filtern"
              className="flex items-center gap-1.5 flex-wrap mb-3"
            >
              {(
                [
                  { key: 'all', label: 'Alle' },
                  { key: 'yellow', label: 'Gelb' },
                  { key: 'red', label: 'Rot' },
                  { key: 'timeout', label: 'Time-Out' },
                ] as const
              ).map((chip) => {
                const active = cardFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCardFilter(chip.key)}
                    className={`pressable focus-ring px-2.5 py-1 rounded-full text-2xs font-semibold transition ${
                      active
                        ? 'bg-accent text-on-accent'
                        : 'bg-surface-2 text-on-surface-variant hover:bg-surface-bright hover:text-on-surface border border-hairline'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {feedError && (
              <div
                role="alert"
                className="mb-3 px-3.5 py-2.5 rounded-xl bg-critical/15 border border-critical/40 text-xs text-critical-soft"
              >
                {feedError}
              </div>
            )}

            {loadingFeed && cards.length === 0 ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
                <RefreshCw className="w-4 h-4 animate-spin text-accent" aria-hidden="true" />
                <span>Klassen-Feed wird geladen…</span>
              </div>
            ) : filteredFeed.length === 0 ? (
              <p className="text-xs text-on-surface-variant bg-surface-2/50 border border-hairline rounded-xl px-3.5 py-4 text-center">
                Keine Einträge für den gewählten Filter im Zeitraum{' '}
                {dateRange === 'today' ? 'Heute' : '7 Tage'}.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredFeed.map((card) => {
                  const isTimeout = timeoutRedCardIds.has(card.id);
                  const presentation = getCardPresentation(card.card_type, isTimeout);
                  const pupilName =
                    pupilNameById.get(card.pupil_id) ?? `Schüler*in #${card.pupil_id}`;
                  const timeLabel = formatCardTimestamp(card.created_at, dateRange);

                  return (
                    <article
                      key={card.id}
                      className={`p-3.5 rounded-xl bg-surface-2 border border-hairline border-l-2 ${presentation.accentBorderClass}`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          {timeLabel && (
                            <span className="text-2xs font-medium text-on-surface-variant tabular-nums">
                              {timeLabel}
                            </span>
                          )}
                          <span className="text-sm font-semibold text-on-surface truncate">
                            {pupilName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-2xs font-semibold ${presentation.pillClass}`}
                          >
                            {presentation.label}
                          </span>
                        </div>
                        {card.teacher_short && (
                          <span className="px-1.5 py-0.5 rounded bg-surface-bright text-on-surface-variant text-2xs font-semibold shrink-0">
                            {card.teacher_short}
                          </span>
                        )}
                      </div>
                      {(card.tag_label || card.note) && (
                        <div className="text-xs text-on-surface-variant flex items-baseline gap-1.5 flex-wrap">
                          {card.tag_label && (
                            <span className="font-medium text-on-surface">{card.tag_label}</span>
                          )}
                          {card.tag_label && card.note && <span aria-hidden="true">·</span>}
                          {card.note && <span className="break-words">{card.note}</span>}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
