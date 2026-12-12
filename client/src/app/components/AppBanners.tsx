import { WifiOff, RefreshCw } from 'lucide-react';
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
  pendingCount?: number;
  failedCount?: number;
  isFlushingOutbox?: boolean;
  onReconnect?: () => void;
  onOpenQueueDrawer?: () => void;
}

/** Alert-load failure, offline/reconnect outbox, and conference-lock notices shown above the main content. */
export function AppBanners({
  yellowAlertError,
  onRetryAlerts,
  isLockedByConference,
  isOnline = true,
  connectionError = null,
  queuedCount = 0,
  pendingCount,
  failedCount = 0,
  isFlushingOutbox = false,
  onReconnect,
  onOpenQueueDrawer,
}: AppBannersProps) {
  const showReconnectBanner = !isOnline || Boolean(connectionError) || queuedCount > 0;
  const activePending = pendingCount ?? Math.max(0, queuedCount - failedCount);
  const savedLabel =
    queuedCount === 1 ? '1 Eintrag lokal gespeichert' : `${queuedCount} Einträge lokal gespeichert`;

  const reconnectPrefix = !isOnline
    ? queuedCount > 0
      ? `Verbindung unterbrochen · ${savedLabel}`
      : 'Verbindung unterbrochen · Einträge werden lokal gespeichert und automatisch gesendet'
    : connectionError
      ? queuedCount > 0
        ? `Verbindung unterbrochen · ${savedLabel}`
        : connectionError
      : isFlushingOutbox
        ? `Sende ${activePending === 1 ? '1 gespeicherten Eintrag' : `${activePending || queuedCount} gespeicherte Einträge`}…`
        : savedLabel;

  return (
    <>
      {/* Offline / Reconnect & Outbox Banner */}
      {showReconnectBanner && (
        <div
          role="status"
          aria-live="polite"
          className="bg-accent-dim/15 border-b border-accent/40 px-3 sm:px-6 py-2 text-sm text-accent"
        >
          <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 font-medium min-w-0">
              {isFlushingOutbox ? (
                <RefreshCw className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span className="text-on-surface tabular-nums">
                {reconnectPrefix}
                {failedCount > 0 && (
                  <>
                    {' · '}
                    <span className="text-critical-soft font-semibold">
                      {failedCount} fehlgeschlagen
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {queuedCount > 0 && onOpenQueueDrawer && (
                <button
                  type="button"
                  onClick={onOpenQueueDrawer}
                  className="pressable focus-ring min-h-[36px] px-3.5 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface border border-hairline font-semibold text-sm transition shrink-0"
                >
                  Warteschlange anzeigen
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
          🔒 Die Notenabstimmung für diese Klasse ist durch die Konferenzleitung gesperrt.
          Änderungen sind deaktiviert.
        </StatusBanner>
      )}
    </>
  );
}
