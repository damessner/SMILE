import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { OutboxEntry, OutboxFailedEntry } from '../services/offlineOutbox';
import { Dialog, IconButton } from './ui';

export interface OutboxDrawerProps {
  pendingEntries: readonly OutboxEntry[];
  failedEntries: readonly OutboxFailedEntry[];
  isOnline: boolean;
  isFlushing: boolean;
  onRetryEntry: (id: string) => void;
  onDismissEntry: (id: string) => void;
  onRetryAll: () => void;
  onClearFailed: () => void;
  onClose: () => void;
}

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('de-AT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Slide-over Warteschlange drawer for inspecting, retrying, and discarding
 * queued offline writes and failed sync attempts.
 */
export const OutboxDrawer: React.FC<OutboxDrawerProps> = ({
  pendingEntries,
  failedEntries,
  isOnline,
  isFlushing,
  onRetryEntry,
  onDismissEntry,
  onRetryAll,
  onClearFailed,
  onClose,
}) => {
  const totalCount = pendingEntries.length + failedEntries.length;

  return (
    <Dialog
      onClose={onClose}
      labelledBy="outbox-drawer-title"
      describedBy="outbox-drawer-subtitle"
      backdropClassName="p-0 justify-end items-stretch"
      panelClassName="w-full max-w-[440px] h-full bg-surface-1 border-l border-hairline-strong shadow-xl flex flex-col"
    >
      {/* Header */}
      <div className="px-6 pt-6 pb-4 border-b border-hairline shrink-0">
        <div className="flex items-center justify-between gap-3">
          <h2 id="outbox-drawer-title" className="text-xl font-bold text-on-surface">
            Warteschlange
          </h2>
          <IconButton
            label="Warteschlange schließen"
            onClick={onClose}
            className="text-on-surface-variant hover:text-on-surface hover:bg-surface-3"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </IconButton>
        </div>
        <p id="outbox-drawer-subtitle" className="text-sm text-on-surface-variant mt-1.5">
          Einträge bleiben auf diesem Gerät gespeichert, bis sie gesendet wurden.
        </p>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {totalCount === 0 ? (
          <div className="py-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-positive-dim/20 border border-positive/30 text-positive flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <p className="text-base font-semibold text-on-surface">Warteschlange ist leer</p>
            <p className="text-sm text-on-surface-variant">
              Alle Einträge wurden erfolgreich synchronisiert.
            </p>
          </div>
        ) : (
          <>
            {/* Section 1: Failed entries */}
            {failedEntries.length > 0 && (
              <section aria-labelledby="outbox-failed-heading" className="space-y-3">
                <h3
                  id="outbox-failed-heading"
                  className="text-sm font-semibold text-critical-soft flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Fehlgeschlagen ({failedEntries.length})</span>
                </h3>
                <div className="space-y-3">
                  {failedEntries.map((entry) => {
                    const timeLabel = formatTime(entry.createdAt);
                    return (
                      <div
                        key={entry.id}
                        className="bg-critical/10 border border-critical/30 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-on-surface selectable">
                            {entry.label}
                            {timeLabel ? (
                              <span className="text-on-surface-variant font-normal tabular-nums">
                                {' '}
                                · {timeLabel}
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <p className="text-sm text-critical-soft flex items-start gap-1.5 selectable">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{entry.errorMessage}</span>
                        </p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onRetryEntry(entry.id)}
                            disabled={isFlushing}
                            className="pressable focus-ring min-h-[36px] px-3 py-1.5 rounded-lg text-sm font-medium bg-surface-3 text-on-surface border border-hairline-strong hover:bg-surface-bright transition inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 shrink-0 ${isFlushing ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span>Erneut senden</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismissEntry(entry.id)}
                            disabled={isFlushing}
                            className="pressable focus-ring min-h-[36px] px-3 py-1.5 rounded-lg text-sm font-medium text-critical-soft hover:bg-critical/15 transition disabled:opacity-50"
                          >
                            Verwerfen
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 2: Pending entries */}
            {pendingEntries.length > 0 && (
              <section aria-labelledby="outbox-pending-heading" className="space-y-3">
                <h3
                  id="outbox-pending-heading"
                  className="text-sm font-semibold text-on-surface-variant flex items-center gap-2"
                >
                  <Clock className="w-4 h-4 shrink-0 text-accent" aria-hidden="true" />
                  <span>Ausstehend ({pendingEntries.length})</span>
                </h3>
                <div className="space-y-3">
                  {pendingEntries.map((entry) => {
                    const timeLabel = formatTime(entry.createdAt);
                    return (
                      <div
                        key={entry.id}
                        className="bg-surface-2 border border-hairline-strong rounded-xl p-4 flex items-center justify-between gap-3"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <p className="text-sm font-medium text-on-surface selectable">
                            {entry.label}
                            {timeLabel ? (
                              <span className="text-on-surface-variant font-normal tabular-nums">
                                {' '}
                                · {timeLabel}
                              </span>
                            ) : null}
                          </p>
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-accent-dim/20 text-accent border border-accent/30 text-2xs font-semibold">
                            {isFlushing ? 'Wird gesendet…' : 'Wartet'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDismissEntry(entry.id)}
                          disabled={isFlushing}
                          aria-label={`Eintrag „${entry.label}“ verwerfen`}
                          title="Verwerfen"
                          className="pressable focus-ring min-h-[36px] min-w-[36px] p-2 rounded-lg text-on-surface-variant hover:text-critical-soft hover:bg-surface-3 transition shrink-0 inline-flex items-center justify-center disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {/* Sticky Footer */}
      <div className="px-6 py-4 bg-surface-1 border-t border-hairline flex items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          onClick={onClearFailed}
          disabled={failedEntries.length === 0 || isFlushing}
          className="pressable focus-ring min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold text-on-surface border border-hairline-strong hover:bg-surface-3 transition disabled:opacity-40"
        >
          Fehlgeschlagene leeren
        </button>
        <button
          type="button"
          onClick={onRetryAll}
          disabled={totalCount === 0 || isFlushing || !isOnline}
          className="flex-1 pressable focus-ring min-h-[44px] px-4 py-2 rounded-xl text-sm font-bold bg-accent text-on-accent hover:brightness-105 transition inline-flex items-center justify-center gap-2 disabled:opacity-40"
        >
          <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{isFlushing ? 'Sende…' : 'Alle senden'}</span>
        </button>
      </div>
    </Dialog>
  );
};
