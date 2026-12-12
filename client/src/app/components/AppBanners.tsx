import { AlertTriangle, WifiOff, RefreshCw } from 'lucide-react';
import { StatusBanner } from '../../components/ui/StatusBanner';
import type { WebUntisOutboxResponse } from '../../services/api';
import { isWebUntisAuthError } from '../hooks/useWebUntisOutbox';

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
  isFlushingOutbox?: boolean;
  onReconnect?: () => void;
  webUntisOutbox?: WebUntisOutboxResponse | null;
  webUntisAccountConnected?: boolean;
  retryingWebUntisOutbox?: boolean;
  onRetryWebUntisOutbox?: () => void;
  onOpenWebUntisConnect?: () => void;
}

/** Alert-load failure, offline/reconnect outbox, WebUntis sync error, and conference-lock notices shown above the main content. */
export function AppBanners({
  yellowAlertError,
  onRetryAlerts,
  isLockedByConference,
  isOnline = true,
  connectionError = null,
  queuedCount = 0,
  isFlushingOutbox = false,
  onReconnect,
  webUntisOutbox = null,
  webUntisAccountConnected = false,
  retryingWebUntisOutbox = false,
  onRetryWebUntisOutbox,
  onOpenWebUntisConnect,
}: AppBannersProps) {
  const showReconnectBanner = !isOnline || Boolean(connectionError) || queuedCount > 0;
  const queueSummary =
    queuedCount === 1
      ? '1 Eintrag in Warteschlange gespeichert (wird automatisch gesendet)'
      : `${queuedCount} Einträge in Warteschlange gespeichert (werden automatisch gesendet)`;

  const reconnectMessage = !isOnline
    ? queuedCount > 0
      ? `Verbindung unterbrochen · ${queueSummary}`
      : 'Verbindung unterbrochen · Einträge werden zwischengespeichert und automatisch gesendet'
    : connectionError
    ? queuedCount > 0
      ? `Verbindung unterbrochen · ${queueSummary}`
      : connectionError
    : isFlushingOutbox
    ? `Sende ${queuedCount === 1 ? '1 gespeicherten Eintrag' : `${queuedCount} gespeicherte Einträge`}…`
    : `${queueSummary}`;

  const webUntisFailedCount = webUntisOutbox?.failedCount ?? 0;
  const webUntisPendingCount = webUntisOutbox?.pendingCount ?? 0;
  const showWebUntisBanner = webUntisFailedCount > 0;
  const firstFailedError =
    webUntisOutbox?.items.find((item) => item.status === 'failed' && item.lastError)?.lastError ??
    null;
  const showWebUntisRetryAction = Boolean(webUntisAccountConnected && onRetryWebUntisOutbox);
  const showWebUntisConnectAction = Boolean(
    onOpenWebUntisConnect && (!webUntisAccountConnected || isWebUntisAuthError(firstFailedError)),
  );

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
              ) : (
                <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{reconnectMessage}</span>
            </div>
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
      )}

      {/* WebUntis Sync Error Banner */}
      {showWebUntisBanner && (
        <StatusBanner
          tone="error"
          liveMode="assertive"
          icon={<AlertTriangle className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />}
          action={
            showWebUntisRetryAction || showWebUntisConnectAction ? (
              <div className="flex flex-wrap items-center gap-2">
                {showWebUntisRetryAction && (
                  <button
                    type="button"
                    onClick={onRetryWebUntisOutbox}
                    disabled={retryingWebUntisOutbox}
                    className="pressable focus-ring min-h-[34px] px-3 py-1 rounded-lg border border-hairline-strong bg-surface-1/80 hover:bg-surface-2 text-on-surface font-semibold text-xs inline-flex items-center gap-1.5 transition shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${retryingWebUntisOutbox ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{retryingWebUntisOutbox ? 'Sende erneut…' : 'Erneut senden'}</span>
                  </button>
                )}
                {showWebUntisConnectAction && (
                  <button
                    type="button"
                    onClick={onOpenWebUntisConnect}
                    className="pressable focus-ring min-h-[34px] px-3 py-1 rounded-lg bg-accent hover:brightness-105 text-on-accent font-bold text-xs transition shrink-0"
                  >
                    WebUntis verknüpfen
                  </button>
                )}
              </div>
            ) : undefined
          }
          className="rounded-none border-x-0 border-t-0 border-b border-critical/30 bg-critical/10 px-3 sm:px-6 py-2.5 text-on-surface flex-wrap"
        >
          <div className="min-w-0 leading-snug">
            <p className="text-sm font-semibold text-on-surface">
              WebUntis-Synchronisation: {webUntisFailedCount} fehlgeschlagen
              {webUntisPendingCount > 0 ? `, ${webUntisPendingCount} ausstehend` : ''}
            </p>
            {firstFailedError && (
              <p className="text-xs text-on-surface-variant truncate sm:whitespace-normal sm:line-clamp-2 mt-0.5">
                Letzter Fehler: {firstFailedError}
              </p>
            )}
          </div>
        </StatusBanner>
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
