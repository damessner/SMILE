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
  pendingCount?: number;
  failedCount?: number;
  isFlushingOutbox?: boolean;
  onReconnect?: () => void;
  webUntisOutbox?: WebUntisOutboxResponse | null;
  webUntisAccountConnected?: boolean;
  retryingWebUntisOutbox?: boolean;
  onRetryWebUntisOutbox?: () => void;
  onOpenWebUntisConnect?: () => void;
  onOpenWebUntisDrawer?: () => void;
  onOpenQueueDrawer?: () => void;
}

/** Alert-load failure, offline/reconnect outbox, WebUntis sync error, and conference-lock notices shown above the main content. */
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
  webUntisOutbox = null,
  webUntisAccountConnected = false,
  retryingWebUntisOutbox = false,
  onRetryWebUntisOutbox,
  onOpenWebUntisConnect,
  onOpenWebUntisDrawer,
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

  const webUntisFailedCount = webUntisOutbox?.failedCount ?? 0;
  const webUntisPendingCount = webUntisOutbox?.pendingCount ?? 0;
  const showWebUntisBanner = webUntisFailedCount > 0;
  const firstFailedError =
    webUntisOutbox?.items.find((item) => item.status === 'failed' && item.lastError)?.lastError ??
    null;
  const canRetryWebUntis = webUntisOutbox?.canRetryAny ?? webUntisAccountConnected;
  const showWebUntisDetailsAction = Boolean(onOpenWebUntisDrawer);
  const showWebUntisRetryAction = Boolean(canRetryWebUntis && onRetryWebUntisOutbox);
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

      {/* WebUntis Sync Error Banner */}
      {showWebUntisBanner && (
        <StatusBanner
          tone="error"
          liveMode="assertive"
          icon={<AlertTriangle className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />}
          action={
            showWebUntisDetailsAction || showWebUntisRetryAction || showWebUntisConnectAction ? (
              <div className="flex flex-wrap items-center gap-2">
                {showWebUntisDetailsAction && (
                  <button
                    type="button"
                    onClick={onOpenWebUntisDrawer}
                    className="pressable focus-ring min-h-[34px] px-3 py-1 rounded-lg border border-hairline-strong bg-surface-1/80 hover:bg-surface-2 text-on-surface font-semibold text-xs transition shrink-0"
                  >
                    Details anzeigen
                  </button>
                )}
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
          className="rounded-none border-x-0 border-t-0 border-b px-6 py-2"
        >
          Gelbe-Karten-Alarm konnte nicht geladen werden: {yellowAlertError}
        </StatusBanner>
      )}

      {/* Conference Locked Banner */}
      {isLockedByConference && (
        <StatusBanner
          tone="error"
          liveMode="polite"
          className="rounded-none border-x-0 border-t-0 border-b px-6 py-2 text-center font-bold"
        >
          🔒 Die Notenabstimmung für diese Klasse ist durch die Konferenzleitung gesperrt.
          Änderungen sind deaktiviert.
        </StatusBanner>
      )}
    </>
  );
}
