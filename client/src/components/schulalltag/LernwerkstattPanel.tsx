import React from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Snowflake,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import type { RunRefreshOptions } from '../../app/refreshCoordinator';
import { LiveRegion } from '../ui';
import { formatElapsedMinutes } from './dateHelpers';

export interface LernwerkstattPanelProps {
  activeTimeouts: TimeoutItem[];
  timeoutHistory: TimeoutItem[];
  loadingTimeouts: boolean;
  timeoutsError: string | null;
  onRefresh: (options?: RunRefreshOptions) => void;
  onResolveTimeout: (id: string, pupilName: string, kind?: 'timeout' | 'cooldown') => void;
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

          <div className="flex items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-surface-3 text-sm font-semibold text-on-surface tabular">
              Aktuell im Raum: <strong className="text-critical">{activeTimeouts.length}</strong>
            </span>
            <button
              type="button"
              onClick={() => onRefresh({ rerunIfInFlight: true })}
              className="pressable focus-ring min-h-[36px] px-3 py-1.5 rounded-xl bg-surface-3 hover:bg-surface-bright text-on-surface text-sm font-semibold transition"
            >
              Aktualisieren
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
              {activeTimeouts.map((item) => (
                <div
                  key={item.id}
                  className={`bg-surface-2 border ${item.kind === 'cooldown' ? 'border-info/50' : 'border-critical/50'} rounded-2xl p-4 shadow-md flex flex-col justify-between`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-2xs font-bold inline-flex items-center gap-1 ${item.kind === 'cooldown' ? 'bg-info/20 text-info' : 'bg-critical/20 text-critical-soft animate-pulse'}`}
                          >
                            {item.kind === 'cooldown' ? (
                              <>
                                <Snowflake className="w-3 h-3" aria-hidden="true" /> Cool-Down aktiv
                              </>
                            ) : (
                              <>
                                <Clock className="w-3 h-3" aria-hidden="true" /> Time-Out aktiv
                              </>
                            )}
                          </span>
                          <span className="text-sm font-semibold text-on-surface-variant">
                            Klasse {item.class_name}
                          </span>
                        </div>
                        <h2 className="text-lg font-bold text-on-surface">{item.pupil_name}</h2>
                      </div>

                      <div className="text-right text-2xs text-on-surface-variant tabular">
                        <div>
                          von <strong className="text-accent">{item.sent_by_short}</strong>
                        </div>
                        <div className="mt-0.5">
                          {new Date(item.sent_at).toLocaleTimeString('de-AT', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          Uhr · {formatElapsedMinutes(item.sent_at)}
                        </div>
                      </div>
                    </div>

                    <div className="bg-surface-lowest/70 border border-hairline rounded-xl p-3 mb-3.5">
                      <div
                        className={`flex items-center gap-1.5 text-2xs font-bold uppercase mb-1 ${item.kind === 'cooldown' ? 'text-info' : 'text-accent'}`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>
                          {item.kind === 'cooldown' ? 'Notiz / Beobachtung:' : 'Arbeitsauftrag:'}
                        </span>
                      </div>
                      <p className="text-sm text-on-surface leading-relaxed selectable">
                        &bdquo;{item.task_assignment}&ldquo;
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onResolveTimeout(item.id, item.pupil_name, item.kind)}
                      className="pressable focus-ring flex-1 py-2.5 px-4 rounded-xl bg-positive-dim hover:brightness-110 text-surface-lowest font-bold text-sm flex items-center justify-center gap-2 transition shadow-sm"
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        {item.kind === 'cooldown'
                          ? 'Cool-Down beenden / Zurück in die Klasse'
                          : 'Arbeitsauftrag erledigt / Zurück in die Klasse'}
                      </span>
                    </button>
                    {canDeleteTimeout(item) && (
                      <button
                        type="button"
                        onClick={() => onDeleteTimeout(item.id, item.pupil_name)}
                        className="icon-button pressable focus-ring text-critical-soft shrink-0"
                        title="Time-Out löschen (z. B. versehentlich doppelt erfasst)"
                        aria-label={`Time-Out von ${item.pupil_name} löschen`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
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
            {timeoutHistory.map((h) => (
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
                    <span className="ml-2 text-on-surface-variant font-normal text-2xs">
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
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-right text-2xs text-positive font-bold">
                    {h.status === 'resolved' ? 'Erledigt' : 'Aktiv'}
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
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
