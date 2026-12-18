import React from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Footprints,
  RefreshCw,
  Snowflake,
  Trash2,
  TriangleAlert,
  UserX,
} from 'lucide-react';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { RunRefreshOptions } from '../../app/refreshCoordinator';
import { LiveRegion } from '../ui';

export interface LernwerkstattPanelProps {
  activeTimeouts: TimeoutItem[];
  timeoutHistory: TimeoutItem[];
  loadingTimeouts: boolean;
  timeoutsError: string | null;
  onRefresh: (options?: RunRefreshOptions) => void;
  onResolveTimeout: (id: string, pupilName: string, kind?: 'timeout' | 'cooldown') => void;
  onCheckInTimeout?: (id: string, pupilName: string) => void;
  onNoShowTimeout?: (id: string, pupilName: string) => void;
  canDeleteTimeout: (item: Pick<TimeoutItem, 'sent_by_teacher_id'>) => boolean;
  onDeleteTimeout: (id: string, pupilName: string) => void;
}

/** Live Lernwerkstatt supervisor view for active Time-Outs, Cool-Downs, and recent 48h history. */
export const LernwerkstattPanel: React.FC<LernwerkstattPanelProps> = ({
  activeTimeouts,
  timeoutHistory,
  loadingTimeouts,
  timeoutsError,
  onRefresh,
  onResolveTimeout,
  onCheckInTimeout,
  onNoShowTimeout,
  canDeleteTimeout,
  onDeleteTimeout,
}) => {
  return (
    <div className="space-y-4">
      <div className="bg-surface-1 border border-hairline rounded-2xl p-4 sm:p-5 shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-hairline">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-critical animate-pulse" />
              <h1 className="text-lg font-bold text-on-surface">
                Lernwerkstatt – Aktive Time-Out &amp; Cool-Down Schüler*innen
              </h1>
            </div>
            <p className="text-sm text-on-surface-variant mt-0.5">
              Disziplinäre Time-Outs und folgenfreie Cool-Downs aus den Klassen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-accent-dim/15 border border-accent-dim/35 text-accent text-sm font-semibold tabular">
              <span className="w-2 h-2 rounded-full bg-accent-dim" aria-hidden="true" />
              <span>Unterwegs: {activeTimeouts.filter((t) => !t.arrived_at).length}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-positive-dim/15 border border-positive-dim/35 text-positive text-sm font-semibold tabular">
              <span className="w-2 h-2 rounded-full bg-positive-dim" aria-hidden="true" />
              <span>Im Raum: {activeTimeouts.filter((t) => Boolean(t.arrived_at)).length}</span>
            </span>
            <button
              type="button"
              onClick={() => onRefresh({ rerunIfInFlight: true })}
              className="pressable focus-ring inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-xl bg-surface-3 hover:bg-surface-bright border border-hairline-strong text-on-surface text-sm font-semibold transition"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Aktualisieren</span>
            </button>
          </div>
        </div>

        {/* Active Timeouts Grid */}
        {timeoutsError && (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-critical/10 border border-critical/35 px-4 py-2.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
              <p className="text-sm text-critical-soft font-medium">{timeoutsError}</p>
            </div>
            <button
              type="button"
              onClick={() => onRefresh()}
              disabled={loadingTimeouts}
              className="pressable focus-ring shrink-0 px-3 py-1.5 rounded-lg bg-critical/15 hover:bg-critical/25 border border-critical/40 text-critical-soft text-2xs font-bold transition disabled:opacity-50"
            >
              Neu laden
            </button>
          </div>
        )}
        <div className="pt-4">
          <LiveRegion>
            {loadingTimeouts && activeTimeouts.length === 0 ? (
              <div className="py-12 text-center text-on-surface-variant text-sm">
                Lade Time-Out Daten...
              </div>
            ) : activeTimeouts.length === 0 ? (
              <div className="py-12 text-center text-on-surface-variant bg-surface-lowest/60 rounded-2xl border border-hairline">
                <CheckCircle2 className="w-10 h-10 text-positive mx-auto mb-2 opacity-85" aria-hidden="true" />
                <p className="font-bold text-on-surface text-base">
                  Aktuell keine Schüler im Time-Out oder Cool-Down!
                </p>
                <p className="text-sm text-on-surface-variant mt-0.5">
                  Sobald eine Lehrkraft eine Schülerin / einen Schüler in die Lernwerkstatt schickt,
                  erscheint sie/er hier live.
                </p>
              </div>
            ) : null}
          </LiveRegion>
          {activeTimeouts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[...activeTimeouts]
                .sort((a, b) => {
                  const aArrived = a.arrived_at ? 1 : 0;
                  const bArrived = b.arrived_at ? 1 : 0;
                  if (aArrived !== bArrived) return aArrived - bArrived;
                  return new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime();
                })
                .map((item) => {
                  const isArrived = Boolean(item.arrived_at);
                  const elapsedMin = Math.max(
                    0,
                    Math.floor((Date.now() - new Date(item.sent_at).getTime()) / 60_000),
                  );
                  const isOverdue = !isArrived && elapsedMin >= 5;
                  const borderClass = isOverdue
                    ? 'border-critical/50'
                    : !isArrived
                      ? item.kind === 'cooldown'
                        ? 'border-info/50'
                        : 'border-accent-dim/50'
                      : 'border-hairline-strong';

                  return (
                    <div
                      key={item.id}
                      className={`bg-surface-2 border ${borderClass} rounded-2xl p-4 shadow-md flex flex-col justify-between gap-3.5`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isArrived && (
                              <span className="px-2.5 py-0.5 rounded-full text-2xs font-bold inline-flex items-center gap-1 bg-positive-dim/15 border border-positive-dim/40 text-positive tabular">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Im Raum ·{' '}
                                {new Date(item.arrived_at!).toLocaleTimeString('de-AT', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-2xs font-bold inline-flex items-center gap-1 ${
                                item.kind === 'cooldown'
                                  ? 'bg-info/15 border border-info/40 text-info'
                                  : 'bg-critical/15 border border-critical/40 text-critical-soft'
                              }`}
                            >
                              {item.kind === 'cooldown' ? (
                                <>
                                  <Snowflake className="w-3 h-3" aria-hidden="true" /> Cool-Down
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3 h-3" aria-hidden="true" /> Time-Out
                                </>
                              )}
                            </span>
                            {!isArrived && (
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-2xs font-bold inline-flex items-center gap-1 tabular ${
                                  isOverdue
                                    ? 'bg-critical/20 border border-critical/45 text-critical-soft'
                                    : 'bg-accent-dim/15 border border-accent-dim/40 text-accent'
                                }`}
                              >
                                {isOverdue ? (
                                  <>
                                    <Clock className="w-3 h-3" aria-hidden="true" /> Überfällig ·{' '}
                                    {elapsedMin} Min.
                                  </>
                                ) : (
                                  <>
                                    <Footprints className="w-3 h-3" aria-hidden="true" />{' '}
                                    Unterwegs · {elapsedMin} Min.
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                          <span className="text-2xs font-semibold text-on-surface-variant bg-surface-3 px-2.5 py-0.5 rounded-lg border border-hairline-strong">
                            Klasse {item.class_name}
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2 mb-3">
                          <h2 className="text-lg font-bold text-on-surface">{item.pupil_name}</h2>
                          <span className="text-2xs text-on-surface-variant tabular shrink-0">
                            von <strong className="text-accent">{item.sent_by_short}</strong> ·{' '}
                            {new Date(item.sent_at).toLocaleTimeString('de-AT', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            Uhr
                          </span>
                        </div>

                        <div className="bg-surface-lowest/70 border border-hairline rounded-xl p-3">
                          <div
                            className={`flex items-center gap-1.5 text-2xs font-bold uppercase mb-1 ${
                              item.kind === 'cooldown' ? 'text-info' : 'text-accent'
                            }`}
                          >
                            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {item.kind === 'cooldown'
                                ? 'Notiz / Beobachtung:'
                                : 'Arbeitsauftrag:'}
                            </span>
                          </div>
                          <p className="text-sm text-on-surface leading-relaxed selectable">
                            &bdquo;{item.task_assignment}&ldquo;
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {!isArrived && onCheckInTimeout && onNoShowTimeout ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onCheckInTimeout(item.id, item.pupil_name)}
                              className="pressable focus-ring flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-accent-dim hover:brightness-110 text-on-accent font-bold text-sm flex items-center justify-center gap-2 transition shadow-sm"
                            >
                              <Check className="w-4 h-4" aria-hidden="true" />
                              <span>Angekommen</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onNoShowTimeout(item.id, item.pupil_name)}
                              className="pressable focus-ring min-h-[44px] py-2.5 px-3.5 rounded-xl bg-critical/15 hover:bg-critical/25 border border-critical/35 text-critical-soft font-bold text-sm flex items-center justify-center gap-1.5 transition"
                            >
                              <UserX className="w-4 h-4" aria-hidden="true" />
                              <span>Nicht erschienen</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onResolveTimeout(item.id, item.pupil_name, item.kind)}
                            className="pressable focus-ring flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-positive-dim hover:brightness-110 text-surface-lowest font-bold text-sm flex items-center justify-center gap-2 transition shadow-sm"
                          >
                            <Check className="w-4 h-4" aria-hidden="true" />
                            <span>
                              {item.kind === 'cooldown'
                                ? 'Cool-Down beenden / Zurück in die Klasse'
                                : 'Arbeitsauftrag erledigt / Zurück in die Klasse'}
                            </span>
                          </button>
                        )}
                        {canDeleteTimeout(item) && (
                          <button
                            type="button"
                            onClick={() => onDeleteTimeout(item.id, item.pupil_name)}
                            className="icon-button pressable focus-ring min-h-[44px] min-w-[44px] text-critical-soft shrink-0"
                            title="Time-Out löschen (z. B. versehentlich doppelt erfasst)"
                            aria-label={`Time-Out von ${item.pupil_name} löschen`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>

      {timeoutHistory.length > 0 && (
        <div className="bg-surface-1 border border-hairline rounded-2xl p-4 shadow-md">
          <h2 className="font-bold text-on-surface text-sm mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-on-surface-variant" />
            <span>Kürzlich erledigte Lernwerkstatt-Einträge (letzte 48 Stunden)</span>
          </h2>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {timeoutHistory.map((h) => {
              const isNoShow = h.status === 'no_show';
              const isResolved = h.status === 'resolved';
              const cleanResolutionNote = h.resolution_note?.trim();
              const statusLabel = isNoShow
                ? 'Nicht erschienen'
                : isResolved
                  ? 'Erledigt'
                  : 'Aktiv';
              const statusColorClass = isNoShow
                ? 'text-critical-soft'
                : isResolved
                  ? 'text-positive'
                  : 'text-accent';

              return (
                <div
                  key={h.id}
                  className="p-3 rounded-xl bg-surface-2 border border-hairline/70 text-sm flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-on-surface">
                      {h.pupil_name} ({h.class_name})
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 text-2xs font-bold ${h.kind === 'cooldown' ? 'bg-info/15 text-info' : 'bg-critical/15 text-critical-soft'}`}
                      >
                        {h.kind === 'cooldown' ? 'Cool-Down' : 'Time-Out'}
                      </span>
                      {h.retroactive && (
                        <span className="ml-1 rounded-full bg-surface-3 px-2 py-0.5 text-2xs font-bold text-on-surface-variant">
                          Nachtrag
                        </span>
                      )}
                      <span className="ml-2 text-on-surface-variant font-normal text-2xs tabular">
                        von {h.sent_by_short} · {new Date(h.sent_at).toLocaleDateString('de-AT')}{' '}
                        {new Date(h.sent_at).toLocaleTimeString('de-AT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="text-2xs text-on-surface-variant italic mt-0.5 truncate max-w-xl selectable">
                      &bdquo;{h.task_assignment}&ldquo;
                    </p>
                    {(cleanResolutionNote || h.resolved_by_short) && (
                      <p
                        className={`text-2xs mt-1 selectable ${
                          isNoShow ? 'text-critical-soft' : 'text-positive'
                        }`}
                      >
                        {cleanResolutionNote ? `Rückmeldung: ${cleanResolutionNote}` : null}
                        {cleanResolutionNote && h.resolved_by_short ? ' · ' : null}
                        {h.resolved_by_short
                          ? isNoShow
                            ? `Gemeldet von ${h.resolved_by_short}`
                            : `Erledigt von ${h.resolved_by_short}`
                          : null}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-right text-2xs font-bold ${statusColorClass}`}>
                      {statusLabel}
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
        </div>
      )}
    </div>
  );
};
