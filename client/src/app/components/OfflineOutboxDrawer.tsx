import { AlertCircle, RefreshCw, Trash2, X } from 'lucide-react';
import { useConfirm } from '../../components/ConfirmDialog';
import { useDialogA11y } from '../../components/ui';
import type { OutboxEntry } from '../../services/offlineOutbox';

export interface OfflineOutboxDrawerProps {
  isOpen: boolean;
  entries: readonly OutboxEntry[];
  isOnline: boolean;
  isFlushing: boolean;
  onClose: () => void;
  onRetryEntry: (id: string) => void;
  onDiscardEntry: (id: string) => void;
  onSendAll: () => void;
  onClearFailed: () => void;
}

interface KindBadgeStyle {
  label: string;
  pillClass: string;
  dotClass: string;
}

function getKindBadge(entry: OutboxEntry): KindBadgeStyle {
  const cardType = entry.payload?.cardType;
  switch (entry.kind) {
    case 'red_card':
      return {
        label: 'Rote Karte',
        pillClass: 'bg-critical/20 text-critical-soft border border-critical/35',
        dotClass: 'bg-critical',
      };
    case 'card':
      return cardType === 'yellow'
        ? {
            label: 'Gelbe Karte',
            pillClass: 'bg-accent/15 text-accent border border-accent/35',
            dotClass: 'bg-accent',
          }
        : {
            label: 'Grüne Karte',
            pillClass: 'bg-positive/15 text-positive border border-positive/35',
            dotClass: 'bg-positive',
          };
    case 'bulk_card':
      return cardType === 'yellow'
        ? {
            label: 'Gelbe Sammel-Karte',
            pillClass: 'bg-accent/15 text-accent border border-accent/35',
            dotClass: 'bg-accent',
          }
        : {
            label: 'Grüne Sammel-Karte',
            pillClass: 'bg-positive/15 text-positive border border-positive/35',
            dotClass: 'bg-positive',
          };
    case 'timeout':
      return {
        label: 'Time-Out',
        pillClass: 'bg-accent/15 text-accent border border-accent/35',
        dotClass: 'bg-accent',
      };
    case 'cooldown':
      return {
        label: 'Cool-Down',
        pillClass: 'bg-info/15 text-info border border-info/35',
        dotClass: 'bg-info',
      };
    case 'timeout_resolve':
      return {
        label: 'Time-Out beenden',
        pillClass: 'bg-positive/15 text-positive border border-positive/35',
        dotClass: 'bg-positive',
      };
    case 'timeout_delete':
      return {
        label: 'Time-Out löschen',
        pillClass: 'bg-critical/20 text-critical-soft border border-critical/35',
        dotClass: 'bg-critical',
      };
    case 'card_revoke':
      return {
        label: 'Karte zurückziehen',
        pillClass: 'bg-critical/20 text-critical-soft border border-critical/35',
        dotClass: 'bg-critical',
      };
    case 'note':
      return {
        label: 'Notiz',
        pillClass: 'bg-positive/15 text-positive border border-positive/35',
        dotClass: 'bg-positive',
      };
    case 'card_note_edit':
      return {
        label: 'Notiz bearbeiten',
        pillClass: 'bg-accent/15 text-accent border border-accent/35',
        dotClass: 'bg-accent',
      };
    case 'rating':
      return {
        label: 'Bewertung',
        pillClass: 'bg-info/15 text-info border border-info/35',
        dotClass: 'bg-info',
      };
  }
}

function formatEntryTime(timestamp: number): string {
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
 * Right-hand slide-over drawer displaying locally persisted offline outbox entries
 * with per-entry retry/discard controls and a bulk send footer.
 */
export function OfflineOutboxDrawer({
  isOpen,
  entries,
  isOnline,
  isFlushing,
  onClose,
  onRetryEntry,
  onDiscardEntry,
  onSendAll,
  onClearFailed,
}: OfflineOutboxDrawerProps) {
  const confirm = useConfirm();
  const { dialogRef, handleKeyDown } = useDialogA11y({
    onClose,
    labelledBy: 'outbox-drawer-title',
    open: isOpen,
  });

  if (!isOpen) return null;

  const failedCount = entries.filter((e) => e.status === 'failed').length;

  const handleClearFailedClick = async () => {
    if (failedCount === 0) return;
    const confirmed = await confirm({
      title:
        failedCount === 1
          ? '1 fehlgeschlagenen Eintrag entfernen?'
          : `${failedCount} fehlgeschlagene Einträge entfernen?`,
      message:
        failedCount === 1
          ? 'Dieser fehlgeschlagene Eintrag wird dauerhaft aus der lokalen Warteschlange entfernt und kann nicht wiederhergestellt werden.'
          : `Alle ${failedCount} fehlgeschlagenen Einträge werden dauerhaft aus der lokalen Warteschlange entfernt und können nicht wiederhergestellt werden.`,
      confirmLabel: 'Entfernen',
      cancelLabel: 'Abbrechen',
      tone: 'danger',
    });
    if (confirmed) {
      onClearFailed();
    }
  };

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
        aria-labelledby="outbox-drawer-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="relative z-10 w-full sm:w-[420px] h-full bg-surface-1 border-l border-hairline sm:rounded-l-2xl shadow-2xl flex flex-col justify-between"
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-hairline flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="outbox-drawer-title" className="text-lg font-bold text-on-surface tabular-nums">
              Offline-Warteschlange ({entries.length})
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Lokal auf diesem Gerät gespeichert · Übersteht Neuladen
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Warteschlange schließen"
            className="focus-ring w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-2 hover:text-on-surface transition shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Chronological Queued Entry Cards */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {entries.length === 0 ? (
            <div className="py-12 text-center text-sm text-on-surface-variant">
              Keine ausstehenden Einträge in der lokalen Warteschlange.
            </div>
          ) : (
            entries.map((entry) => {
              const badge = getKindBadge(entry);
              const timeLabel = formatEntryTime(entry.createdAt);
              const primaryTitle = entry.pupilName
                ? entry.className
                  ? `${entry.pupilName} · ${entry.className}`
                  : entry.pupilName
                : entry.label;
              const secondaryParts = [
                entry.detail || (primaryTitle !== entry.label ? entry.label : null),
                timeLabel || null,
              ].filter(Boolean);
              const isFailed = entry.status === 'failed';
              const isSending = entry.status === 'sending';

              return (
                <div
                  key={entry.id}
                  className={`p-3.5 rounded-xl space-y-2.5 ${
                    isFailed
                      ? 'bg-critical/10 border border-critical/45'
                      : 'bg-surface-0/70 border border-hairline'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-2xs font-semibold ${badge.pillClass}`}
                    >
                      {badge.label}
                    </span>
                    {isFailed ? (
                      <span className="text-2xs font-semibold text-critical-soft">
                        Fehlgeschlagen
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onDiscardEntry(entry.id)}
                        disabled={isSending}
                        aria-label={`Eintrag verwerfen: ${entry.label}`}
                        title="Eintrag verwerfen"
                        className="focus-ring p-1 rounded-md text-on-surface-variant hover:text-critical-soft transition disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-on-surface truncate">
                      {primaryTitle}
                    </div>
                    {secondaryParts.length > 0 && (
                      <div className="text-xs text-on-surface-variant tabular-nums mt-0.5 break-words">
                        {secondaryParts.join(' · ')}
                      </div>
                    )}
                  </div>

                  {isFailed ? (
                    <>
                      <p className="text-xs text-critical-soft flex items-start gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{entry.lastError || 'Eintrag konnte nicht gesendet werden.'}</span>
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onRetryEntry(entry.id)}
                          disabled={isFlushing || !isOnline}
                          className="pressable focus-ring px-3 py-1.5 rounded-lg bg-accent hover:brightness-105 text-on-accent text-xs font-bold transition disabled:opacity-50"
                        >
                          Erneut senden
                        </button>
                        <button
                          type="button"
                          onClick={() => onDiscardEntry(entry.id)}
                          className="pressable focus-ring px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-on-surface-variant hover:text-on-surface border border-hairline text-xs font-medium transition"
                        >
                          Verwerfen
                        </button>
                      </div>
                    </>
                  ) : isSending ? (
                    <div className="text-2xs text-accent flex items-center gap-1.5 font-medium">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>Wird gesendet…</span>
                    </div>
                  ) : (
                    <div className="text-2xs text-on-surface-variant flex items-center gap-1.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`}
                        aria-hidden="true"
                      />
                      <span>
                        {isOnline ? 'Wartet auf Synchronisierung' : 'Wartet auf Verbindung'}
                      </span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Drawer Footer */}
        <div className="p-4 border-t border-hairline bg-surface-0/80 space-y-2 safe-bottom">
          <button
            type="button"
            onClick={onSendAll}
            disabled={!isOnline || isFlushing || entries.length === 0}
            className="pressable focus-ring w-full py-2.5 px-4 rounded-xl bg-accent hover:brightness-105 text-on-accent text-sm font-bold transition disabled:opacity-50"
          >
            {isFlushing ? 'Sende Einträge…' : 'Alle jetzt senden'}
          </button>
          {failedCount > 0 && (
            <button
              type="button"
              onClick={() => void handleClearFailedClick()}
              disabled={isFlushing}
              className="pressable focus-ring w-full py-2 px-4 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-2 text-xs font-medium transition disabled:opacity-50"
            >
              Fehlgeschlagene entfernen
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
