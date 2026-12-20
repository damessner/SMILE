import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, WifiOff, RefreshCw } from 'lucide-react';
import { StatusBanner } from '../../components/ui/StatusBanner';
import type { WebUntisOutboxResponse } from '../../services/api';
import type { HandoffAlert } from '../hooks/useHandoffAlerts';
import { isWebUntisAuthError } from '../hooks/useWebUntisOutbox';

const MAX_VISIBLE_HANDOFFS = 3;

function formatHandoffTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleTimeString('de-AT', {
    hour: '2-digit',
    minute: '2-digit',
  })} Uhr`;
}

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
  handoffAlerts?: HandoffAlert[];
  onDismissHandoffAlert?: (id: string) => void;
  onDismissAllHandoffAlerts?: () => void;
}

/** Alert-load failure, offline/reconnect outbox, WebUntis sync error, handoff, and conference-lock notices shown above the main content. */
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
  handoffAlerts = [],
  onDismissHandoffAlert,
  onDismissAllHandoffAlerts,
}: AppBannersProps) {
  const [handoffsExpanded, setHandoffsExpanded] = useState(false);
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

      {/* Persistent Lernwerkstatt Handoff Alerts (no_show & resolved) */}
      {handoffAlerts.length > 0 && (() => {
        const hasOverflow = handoffAlerts.length > MAX_VISIBLE_HANDOFFS;
        const visibleAlerts =
          hasOverflow && !handoffsExpanded
            ? handoffAlerts.slice(0, MAX_VISIBLE_HANDOFFS)
            : handoffAlerts;
        const hiddenCount = handoffAlerts.length - visibleAlerts.length;

        return (
          <section
            aria-label="Lernwerkstatt Übergabe-Meldungen"
            className="max-w-[1600px] w-full mx-auto px-3 sm:px-6 pt-3 space-y-2.5"
          >
            {visibleAlerts.map((alert) => {
              const isNoShow = alert.status === 'no_show';
              const classSuffix = alert.className ? ` (Klasse ${alert.className})` : '';
              const formattedTime = formatHandoffTime(alert.resolvedAt);
              const heading = isNoShow
                ? `Nicht erschienen: ${alert.pupilName}${classSuffix}`
                : `Rückkehr aus der Lernwerkstatt: ${alert.pupilName}${classSuffix}`;
              const noteText = alert.resolutionNote
                ? isNoShow
                  ? alert.resolutionNote
                  : `Rückmeldung: ${alert.resolutionNote}`
                : isNoShow
                  ? 'Nicht in der Lernwerkstatt erschienen · bitte Verbleib prüfen'
                  : 'Zurück in der Klasse';

              return (
                <StatusBanner
                  key={alert.id}
                  tone={isNoShow ? 'error' : 'success'}
                  liveMode={isNoShow ? 'assertive' : 'polite'}
                  icon={
                    <span
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                        isNoShow
                          ? 'bg-critical/15 border-critical/30 text-critical'
                          : 'bg-positive/15 border-positive/30 text-positive'
                      }`}
                    >
                      {isNoShow ? (
                        <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      )}
                    </span>
                  }
                  action={
                    onDismissHandoffAlert ? (
                      <button
                        type="button"
                        onClick={() => onDismissHandoffAlert(alert.id)}
                        className={`pressable focus-ring min-h-[44px] px-4 py-2 rounded-full border font-semibold text-sm transition shrink-0 ${
                          isNoShow
                            ? 'bg-critical/15 hover:bg-critical/25 border-critical/40 text-critical-soft'
                            : 'bg-positive/15 hover:bg-positive/25 border-positive/35 text-positive'
                        }`}
                      >
                        Verstanden
                      </button>
                    ) : undefined
                  }
                  className={`px-4 py-3 text-on-surface flex-wrap sm:flex-nowrap ${
                    isNoShow
                      ? 'bg-critical/10 border-critical/35'
                      : 'bg-positive/10 border-positive/35'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
                    <span
                      className={`text-sm font-bold ${
                        isNoShow ? 'text-critical-soft' : 'text-positive'
                      }`}
                    >
                      {heading}
                    </span>
                    {formattedTime && (
                      <span
                        className={`text-2xs font-medium tabular ${
                          isNoShow ? 'text-critical-soft' : 'text-positive'
                        }`}
                      >
                        {formattedTime}
                      </span>
                    )}
                    <span className="text-sm text-on-surface selectable">
                      {noteText}
                    </span>
                  </div>
                </StatusBanner>
              );
            })}

            {(hasOverflow || (handoffAlerts.length > 1 && onDismissAllHandoffAlerts)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {hasOverflow ? (
                  <button
                    type="button"
                    onClick={() => setHandoffsExpanded((prev) => !prev)}
                    aria-expanded={handoffsExpanded}
                    className="pressable focus-ring min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface-variant hover:text-on-surface text-sm font-semibold inline-flex items-center gap-1.5 transition"
                  >
                    {handoffsExpanded ? (
                      <>
                        <ChevronUp className="w-4 h-4" aria-hidden="true" />
                        <span>Weniger anzeigen</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {hiddenCount === 1
                            ? 'Weitere 1 Meldung anzeigen'
                            : `Weitere ${hiddenCount} Meldungen anzeigen`}
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <span />
                )}

                {handoffAlerts.length > 1 && onDismissAllHandoffAlerts && (
                  <button
                    type="button"
                    onClick={onDismissAllHandoffAlerts}
                    className="pressable focus-ring min-h-[44px] px-3.5 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 border border-hairline text-on-surface text-sm font-semibold transition"
                  >
                    Alle bestätigen ({handoffAlerts.length})
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })()}
    </>
  );
}
