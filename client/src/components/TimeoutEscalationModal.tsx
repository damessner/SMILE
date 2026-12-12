import React, { useState, useEffect } from 'react';
import {
  X,
  PhoneCall,
  CheckCircle2,
  AlertTriangle,
  FileText,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { getTimeoutEscalations, acknowledgeTimeoutEscalation } from '../services/api';
import { Dialog, FormField, IconButton, SegmentedTabs, StatusBanner, TabPanel } from './ui';

interface PendingEscalation {
  pupilId: number;
  pupilName: string;
  classId: number;
  className: string;
  milestoneCount: number;
  totalTimeouts: number;
  timeoutsHistory: Array<{
    id: string;
    sent_at: string;
    task_assignment: string;
    status: string;
    resolved_at?: string;
    sent_by_short: string;
  }>;
}

interface HandledEscalation {
  pupilId: number;
  pupilName: string;
  className: string;
  milestoneCount: number;
  handledAt: string;
  handledByShort: string;
  handledByName: string;
  notes?: string;
  totalTimeouts: number;
}

interface TimeoutEscalationModalProps {
  onClose: () => void;
  onUpdated?: () => void;
}

export const TimeoutEscalationModal: React.FC<TimeoutEscalationModalProps> = ({
  onClose,
  onUpdated,
}) => {
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<PendingEscalation[]>([]);
  const [handled, setHandled] = useState<HandledEscalation[]>([]);
  const [activeTab, setActiveTab] = useState<'pending' | 'handled'>('pending');
  const [expandedPupilId, setExpandedPupilId] = useState<number | null>(null);
  const [notesInput, setNotesInput] = useState<Record<number, string>>({});
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getTimeoutEscalations();
      setPending(res.pendingEscalations || []);
      setHandled(res.handledEscalations || []);
      setHasLoaded(true);
    } catch {
      setError('Die Time-Out-Eskalationen konnten nicht geladen werden. Bitte versuchen Sie es erneut.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAcknowledge = async (item: PendingEscalation) => {
    const note = notesInput[item.pupilId]?.trim() || 'Eltern verständigt & Nachholtermin am Nachmittag vereinbart';
    setSubmittingId(item.pupilId);
    setError(null);
    try {
      await acknowledgeTimeoutEscalation(item.pupilId, item.milestoneCount, note);
      await loadData();
      if (onUpdated) onUpdated();
    } catch (e: any) {
      setError(e.message || 'Fehler beim Bestätigen der Time-Out-Eskalation');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="timeout-escalation-modal-title"
      panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-lg overflow-hidden"
    >
        {/* Top Header */}
        <div className="p-5 px-6 border-b border-hairline bg-surface-1/90 flex items-center justify-between gap-4 flex-shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
              <span className="text-sm uppercase font-bold tracking-wider text-amber-400">
                Schulleitung
              </span>
            </div>
            <h2 id="timeout-escalation-modal-title" className="text-xl font-bold text-on-surface mt-0.5 flex flex-wrap items-center gap-2">
              <span>Time-Out-Eskalationen &amp; Elternvereinbarungen</span>
              <span className="text-sm px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold whitespace-nowrap">
                Time-Out-Eskalationen (3., 6., 9. …)
              </span>
            </h2>
            <p className="text-sm text-on-surface-muted mt-0.5">
              Dokumentation der Elternverständigung &amp; Vereinbarung von Nachholterminen am Nachmittag
            </p>
          </div>

          <IconButton
            label="Schließen"
            variant="secondary"
            onClick={onClose}
            className="text-on-surface-muted hover:text-on-surface bg-surface-2 hover:bg-surface-3 border-transparent"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>

        {/* Tabs Bar */}
        <div className="p-3 px-6 bg-surface-0/60 border-b border-hairline flex items-center justify-between gap-3 flex-shrink-0">
          <SegmentedTabs<'pending' | 'handled'>
            mode="tabs"
            variant="custom"
            idPrefix="timeout-escalation"
            aria-label="Eskalationslisten"
            value={activeTab}
            onChange={setActiveTab}
            className="flex items-center gap-2"
            itemClassName="px-3.5 py-1.5 rounded-xl font-bold text-sm flex items-center gap-1.5 transition"
            inactiveItemClassName="bg-surface-2 text-on-surface-variant hover:text-on-surface"
            items={[
              {
                value: 'pending',
                label: `Offene Time-Out-Eskalationen (${pending.length})`,
                icon: <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />,
                activeClassName: 'bg-rose-500 text-on-surface font-bold shadow-md shadow-sm',
              },
              {
                value: 'handled',
                label: `Erledigte Vereinbarungen (${handled.length})`,
                icon: <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />,
                activeClassName: 'bg-emerald-500 text-on-accent font-bold shadow-md shadow-sm',
              },
            ]}
          />

          <span className="text-2xs text-on-surface-muted hidden sm:inline">
            Time-Out-Eskalation wird automatisch beim 3., 6., 9., 12. Time-Out ausgelöst
          </span>
        </div>

        {/* Error notification when data was already loaded */}
        {error && hasLoaded && (
          <StatusBanner
            tone="error"
            icon={<AlertTriangle className="w-4 h-4" />}
            action={
              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                className="pressable focus-ring shrink-0 px-3 py-1 rounded-lg bg-critical/20 hover:bg-critical/30 border border-critical/40 text-critical-soft text-2xs font-bold transition disabled:opacity-50"
              >
                Erneut versuchen
              </button>
            }
            className="rounded-none border-x-0 border-t-0 border-b border-critical/30 bg-critical/15 px-6 py-2.5 text-critical-soft flex-shrink-0"
          >
            {error}
          </StatusBanner>
        )}

        {/* Modal Body */}
        <TabPanel
          idPrefix="timeout-escalation"
          value={activeTab}
          className="flex-1 overflow-y-auto p-6 space-y-4"
        >
          {loading ? (
            <div className="py-16 text-center text-on-surface-muted text-sm">
              Lade Time-Out-Eskalationen...
            </div>
          ) : error && !hasLoaded ? (
            <div
              role="alert"
              className="py-12 px-6 text-center bg-surface-2 rounded-3xl border border-critical/35 space-y-3"
            >
              <div className="w-12 h-12 rounded-2xl bg-critical/15 border border-critical/30 text-critical flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="font-bold text-on-surface text-base">
                  Time-Out-Eskalationen konnten nicht geladen werden
                </p>
                <p className="text-sm text-on-surface-variant max-w-md mx-auto">
                  {error}
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void loadData()}
                  className="pressable focus-ring px-4 py-2 rounded-xl bg-accent hover:brightness-110 text-on-accent font-bold text-sm transition"
                >
                  Erneut versuchen
                </button>
              </div>
            </div>
          ) : activeTab === 'pending' ? (
            pending.length === 0 ? (
              <div className="py-16 text-center text-on-surface-muted text-sm bg-surface-0/40 rounded-3xl border border-hairline">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-2 opacity-80" />
                <p className="font-bold text-on-surface text-base">Keine offenen Time-Out-Eskalationen!</p>
                <p className="text-sm text-on-surface-muted mt-1">
                  Alle Schüler*innen mit mindestens 3 Time-Outs wurden bereits von der Schulleitung bearbeitet.
                </p>
              </div>
            ) : (
              pending.map((item) => {
                const isExpanded = expandedPupilId === item.pupilId;
                const isSubmitting = submittingId === item.pupilId;

                return (
                  <div
                    key={`${item.pupilId}-${item.milestoneCount}`}
                    className="bg-surface-1 border-2 border-rose-500/40 rounded-3xl p-5 shadow-lg hover:border-rose-500/60 transition"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-hairline">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-sm font-bold animate-pulse">
                            🚨 {item.milestoneCount}. Time-Out erreicht!
                          </span>
                          <span className="text-sm text-on-surface-muted font-bold">
                            Klasse {item.className}
                          </span>
                        </div>
                        <h3 className="text-xl font-bold text-on-surface">
                          {item.pupilName}
                        </h3>
                        <p className="text-sm text-on-surface-muted mt-0.5">
                          Gesamtanzahl: <strong className="text-on-surface">{item.totalTimeouts} Time-Outs</strong> im Schuljahr
                        </p>
                      </div>

                      {/* Toggle History Details */}
                      <button
                        onClick={() => setExpandedPupilId(isExpanded ? null : item.pupilId)}
                        className="px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-sm font-bold text-on-surface-variant hover:text-on-surface flex items-center gap-1.5 transition self-start"
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-400" />
                        <span>{isExpanded ? 'Verlauf ausblenden' : `Alle ${item.totalTimeouts} Time-Outs ansehen`}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    {/* Expandable History of Timeouts */}
                    {isExpanded && (
                      <div className="py-3 border-b border-hairline space-y-2">
                        <div className="text-2xs font-bold uppercase text-on-surface-muted tracking-wider">
                          Protokoll aller bisherigen Time-Outs:
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                          {item.timeoutsHistory.map((th, idx) => (
                            <div
                              key={th.id}
                              className="p-2.5 rounded-2xl bg-surface-0 border border-hairline text-sm flex flex-col gap-1"
                            >
                              <div className="flex items-center justify-between text-2xs">
                                <span className="font-bold text-amber-300">
                                  #{idx + 1} Time-Out · von {th.sent_by_short}
                                </span>
                                <span className="text-on-surface-muted">
                                  {new Date(th.sent_at).toLocaleDateString('de-AT', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-on-surface-variant italic text-2xs">
                                Auftrag: &bdquo;{th.task_assignment}&ldquo;
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* SLC Action Box: Notes & Button */}
                    <div className="pt-4 flex flex-col md:flex-row md:items-end justify-between gap-4">
                      <FormField
                        label="Vereinbarter Nachholtermin / Gesprächsnotiz (optional):"
                        labelClassName="text-2xs font-bold uppercase text-on-surface-muted block mb-1"
                        className="flex-1"
                      >
                        <input
                          type="text"
                          value={notesInput[item.pupilId] || ''}
                          onChange={(e) =>
                            setNotesInput((prev) => ({ ...prev, [item.pupilId]: e.target.value }))
                          }
                          placeholder="z.B. Nachholtermin Freitag 14:00 Uhr mit Mutter vereinbart..."
                          className="w-full px-3 py-2 rounded-xl bg-surface-0 border border-hairline text-sm text-on-surface placeholder:text-on-surface-muted focus:border-amber-400"
                        />
                      </FormField>

                      <button
                        onClick={() => handleAcknowledge(item)}
                        disabled={isSubmitting}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-on-accent font-bold text-sm flex items-center gap-2 shadow-lg shadow-sm transition active:scale-95 flex-shrink-0"
                      >
                        <PhoneCall className="w-4 h-4" />
                        <span>
                          {isSubmitting
                            ? 'Speichere...'
                            : 'Eltern verständigt & Nachholtermin vereinbart'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : (
            /* Handled Escalations Tab */
            handled.length === 0 ? (
              <div className="py-16 text-center text-on-surface-muted text-sm">
                Noch keine erledigten Vereinbarungen hinterlegt.
              </div>
            ) : (
              <div className="space-y-3">
                {handled.map((h, i) => (
                  <div
                    key={i}
                    className="p-4 rounded-2xl bg-surface-0/70 border border-hairline flex flex-col md:flex-row md:items-center justify-between gap-3 text-sm"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-bold text-on-surface text-sm">
                        <span>{h.pupilName} ({h.className})</span>
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-2xs font-bold">
                          {h.milestoneCount}. Time-Out erledigt
                        </span>
                      </div>
                      <p className="text-on-surface-muted text-sm mt-0.5">
                        Notiz: <span className="text-on-surface">{h.notes}</span>
                      </p>
                    </div>

                    <div className="text-right text-2xs text-on-surface-muted flex-shrink-0">
                      <div>Bearbeitet von <strong className="text-on-surface-variant">{h.handledByShort}</strong></div>
                      <div>
                        {new Date(h.handledAt).toLocaleDateString('de-AT', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </TabPanel>

        {/* Footer */}
        <div className="p-3 px-6 border-t border-hairline bg-surface-1/90 flex items-center justify-end flex-shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface font-bold text-sm transition"
          >
            Schließen
          </button>
        </div>
    </Dialog>
  );
};
