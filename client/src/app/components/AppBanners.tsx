import { WifiOff, RefreshCw, AlertCircle } from 'lucide-react';
import { StatusBanner } from '../../components/ui/StatusBanner';

export interface YellowCardAlert {
  pupil_id: number;
  pupil_name: string;
  class_name: string;
  yellow_count: number;
}

export interface AppBannersProps {
  yellowAlertError: string | null;
  yellowAlerts: YellowCardAlert[];
  onRetryAlerts: () => void;
  isLockedByConference: boolean;
  isOnline?: boolean;
  connectionError?: string | null;
  queuedCount?: number;
  failedCount?: number;
  isFlushingOutbox?: boolean;
  onReconnect?: () => void;
  onOpenOutbox?: () => void;
}

/** Alert-load failure, offline/reconnect outbox, and conference-lock notices shown above the main content. */
export function AppBanners({
  yellowAlertError,
  onRetryAlerts,
  isLockedByConference,
  isOnline = true,
  connectionError = null,
  queuedCount = 0,
  failedCount = 0,
  isFlushingOutbox = false,
  onReconnect,
  onOpenOutbox,
}: AppBannersProps) {
  const totalOutboxCount = queuedCount + failedCount;
  const showReconnectBanner = !isOnline || Boolean(connectionError) || totalOutboxCount > 0;
  const queueSummary =
    queuedCount > 0 && failedCount > 0
      ? `${queuedCount} ausstehend, ${failedCount} fehlgeschlagen`
      : failedCount > 0
      ? failedCount === 1
        ? '1 Eintrag fehlgeschlagen'
        : `${failedCount} Einträge fehlgeschlagen`
      : queuedCount === 1
      ? '1 Eintrag in Warteschlange gespeichert (wird automatisch gesendet)'
      : `${queuedCount} Einträge in Warteschlange gespeichert (werden automatisch gesendet)`;

  const reconnectMessage = !isOnline
    ? totalOutboxCount > 0
      ? `Verbindung unterbrochen · ${queueSummary}`
      : 'Verbindung unterbrochen · Einträge werden zwischengespeichert und automatisch gesendet'
    : connectionError
    ? totalOutboxCount > 0
      ? `Verbindung unterbrochen · ${queueSummary}`
      : connectionError
    : isFlushingOutbox
    ? `Sende ${queuedCount === 1 ? '1 gespeicherten Eintrag' : `${queuedCount} gespeicherte Einträge`}…`
    : failedCount > 0 && queuedCount > 0
    ? `Warteschlange · ${queueSummary}`
    : `${queueSummary}`;

  return (
    <>
      {/* Offline / Reconnect & Outbox Banner */}
      {showReconnectBanner && (
        <div
          role="status"
          aria-live="polite"
          className="bg-accent-dim/15 border-b border-accent/40 px-3 sm:px-6 py-2.5 text-sm text-accent"
        >
          <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 font-medium min-w-0">
              {isFlushingOutbox ? (
                <RefreshCw className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : isOnline && !connectionError && failedCount > 0 ? (
                <AlertCircle className="w-4 h-4 shrink-0 text-critical-soft" aria-hidden="true" />
              ) : (
                <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{reconnectMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {totalOutboxCount > 0 && onOpenOutbox && (
                <button
                  type="button"
                  onClick={onOpenOutbox}
                  className="pressable focus-ring min-h-[36px] px-3.5 py-1.5 rounded-xl border border-accent/40 text-accent hover:bg-accent-dim/15 font-semibold text-sm transition shrink-0"
                >
                  Einträge ansehen
                </button>
              )}
              {onReconnect && (
                <button
                  type="button"
                  onClick={onReconnect}
                  disabled={isFlushingOutbox}
                  className="pressable focus-ring min-h-[36px] px-3.5 py-1.5 rounded-xl bg-accent hover:brightness-105 text-on-accent font-bold text-sm transition shrink-0 disabled:opacity-60"
                >
                  Jetzt verbinden
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Alert Load Error Banner */}
      {yellowAlertError && (
        <StatusBanner
          tone="error"
          action={
            <button
              type="button"
              onClick={onRetryAlerts}
              className="focus-ring underline underline-offset-2 font-bold shrink-0"
            >
              Erneut versuchen
            </button>
          }
          className="rounded-none border-x-0 border-t-0 border-b border-rose-500/30 bg-rose-500/15 px-6 py-2 text-rose-200"
        >
          Gelbe-Karten-Alarm konnte nicht geladen werden: {yellowAlertError}
        </StatusBanner>
      )}

      {/* Conference Locked Banner */}
      {isLockedByConference && (
        <StatusBanner
          tone="error"
          liveMode="polite"
          className="rounded-none border-x-0 border-t-0 border-b border-red-500/40 bg-red-500/20 px-6 py-2 text-red-300 text-center font-bold"
        >
          🔒 Die Notenabstimmung für diese Klasse ist durch die Konferenzleitung gesperrt. Änderungen sind deaktiviert.
        </StatusBanner>
      )}
    </>
  );
}
