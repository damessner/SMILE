import { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw, Trash2, X } from 'lucide-react';
import { Drawer } from '../../components/ui';
import { localDateKey } from '../../components/schulalltag/dateHelpers';
import type { WebUntisOutboxItem } from '../../services/api';
import { isWebUntisAuthError } from '../hooks/useWebUntisOutbox';

export interface WebUntisOutboxDrawerProps {
  isOpen: boolean;
  items: readonly WebUntisOutboxItem[];
  canRetryAny: boolean;
  accountConnected: boolean;
  retryingAll: boolean;
  clearingFailed: boolean;
  busyItemIds: ReadonlySet<string>;
  onClose: () => void;
  onRetryItem: (id: string) => void;
  onDiscardItem: (id: string) => void;
  onRetryAll: () => void;
  onClearFailed: () => void;
  onOpenConnect?: () => void;
}

interface EventKindBadgeStyle {
  label: string;
  pillClass: string;
  dotClass: string;
}

function getEventKindBadge(eventKind: string | null | undefined): EventKindBadgeStyle {
  switch (eventKind) {
    case 'green':
      return {
        label: 'Grüne Karte',
        pillClass: 'bg-positive/15 text-positive border border-positive/35',
        dotClass: 'bg-positive',
      };
    case 'yellow':
      return {
        label: 'Gelbe Karte',
        pillClass: 'bg-accent/15 text-accent border border-accent/35',
        dotClass: 'bg-accent',
      };
    case 'red':
      return {
        label: 'Rote Karte',
        pillClass: 'bg-critical/20 text-critical-soft border border-critical/35',
        dotClass: 'bg-critical',
      };
    case 'timeout':
      return {
        label: 'Time-Out',
        pillClass: 'bg-caution/15 text-caution border border-caution/35',
        dotClass: 'bg-caution',
      };
    case 'cooldown':
      return {
        label: 'Cool-Down',
        pillClass: 'bg-info/15 text-info border border-info/35',
        dotClass: 'bg-info',
      };
    default:
      return {
        label: 'Klassenbucheintrag',
        pillClass: 'bg-surface-2 text-on-surface-variant border border-hairline',
        dotClass: 'bg-on-surface-variant',
      };
  }
}

function formatEntryDateTime(date: string | null, time: string | null, createdAt: string): string {
  const todayKey = localDateKey();
  if (date) {
    let dateLabel = date;
    if (date === todayKey) {
      dateLabel = 'Heute';
    } else {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
      if (match) {
        dateLabel = `${match[3]}.${match[2]}.${match[1]}`;
      }
    }
    return time ? `${dateLabel} ${time}` : dateLabel;
  }
  try {
    return new Date(createdAt).toLocaleTimeString('de-AT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDeliveryModeLabel(deliveryMode?: 'personal' | 'service'): string {
  return deliveryMode === 'service' ? 'Dienstkonto' : 'Persönliches Konto';
}

function getWebUntisItemTitle(item: WebUntisOutboxItem, fallbackLabel: string): string {
  return item.pupilName
    ? item.className
      ? `${item.pupilName} · ${item.className}`
      : item.pupilName
    : item.className
      ? `Klasse ${item.className}`
      : fallbackLabel;
}

interface WebUntisDrawerSnapshot {
  isOpen: boolean;
  retryingAll: boolean;
  clearingFailed: boolean;
  busyIds: Set<string>;
  itemCount: number;
  pendingOrProcessingCount: number;
  failedAttempts: Map<string, number>;
  processingIds: Set<string>;
}

/**
 * Right-hand slide-over drawer displaying server-side WebUntis sync outbox entries
 * with per-entry inspection, retry, and discard controls plus sticky bulk actions.
 */
export function WebUntisOutboxDrawer({
  isOpen,
  items,
  canRetryAny,
  accountConnected,
  retryingAll,
  clearingFailed,
  busyItemIds,
  onClose,
  onRetryItem,
  onDiscardItem,
  onRetryAll,
  onClearFailed,
  onOpenConnect,
}: WebUntisOutboxDrawerProps) {
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const [alertAnnouncement, setAlertAnnouncement] = useState('');
  const prevRef = useRef<WebUntisDrawerSnapshot>({
    isOpen: false,
    retryingAll: false,
    clearingFailed: false,
    busyIds: new Set(),
    itemCount: 0,
    pendingOrProcessingCount: 0,
    failedAttempts: new Map(),
    processingIds: new Set(),
  });

  useEffect(() => {
    const busyIds = new Set(busyItemIds);
    const failedItems = items.filter((item) => item.status === 'failed');
    const pendingOrProcessingCount = items.filter(
      (item) => item.status === 'pending' || item.status === 'processing',
    ).length;
    const failedAttempts = new Map(failedItems.map((item) => [item.id, item.attempts]));
    const processingIds = new Set(
      items.filter((item) => item.status === 'processing').map((item) => item.id),
    );
    const current: WebUntisDrawerSnapshot = {
      isOpen,
      retryingAll,
      clearingFailed,
      busyIds,
      itemCount: items.length,
      pendingOrProcessingCount,
      failedAttempts,
      processingIds,
    };
    const prev = prevRef.current;

    if (!isOpen) {
      if (prev.isOpen) {
        setStatusAnnouncement('');
        setAlertAnnouncement('');
      }
      prevRef.current = current;
      return;
    }

    if (!prev.isOpen) {
      prevRef.current = current;
      return;
    }

    const newlyFailed = failedItems.filter(
      (item) =>
        !prev.failedAttempts.has(item.id) ||
        (prev.failedAttempts.get(item.id) ?? 0) < item.attempts,
    );

    if (retryingAll && !prev.retryingAll) {
      setStatusAnnouncement('Alle fehlgeschlagenen WebUntis-Einträge werden erneut gesendet…');
    } else if (clearingFailed && !prev.clearingFailed) {
      setStatusAnnouncement('Fehlgeschlagene WebUntis-Einträge werden entfernt…');
    } else {
      const startedBusyId = Array.from(busyIds).find((id) => !prev.busyIds.has(id));
      const startedProcessingId = Array.from(processingIds).find(
        (id) => !prev.processingIds.has(id),
      );
      const activeId = startedBusyId ?? startedProcessingId;
      if (activeId) {
        const activeItem = items.find((item) => item.id === activeId);
        if (activeItem) {
          const title = getWebUntisItemTitle(
            activeItem,
            getEventKindBadge(activeItem.eventKind).label,
          );
          setStatusAnnouncement(`WebUntis-Eintrag wird gesendet: ${title}…`);
        }
      }
    }

    const [singleFailed] = newlyFailed;
    if (newlyFailed.length === 1 && singleFailed) {
      const title = getWebUntisItemTitle(
        singleFailed,
        getEventKindBadge(singleFailed.eventKind).label,
      );
      setAlertAnnouncement(
        `WebUntis-Eintrag fehlgeschlagen (${title}): ${singleFailed.lastError || 'Eintrag konnte nicht an WebUntis gesendet werden.'}`,
      );
    } else if (newlyFailed.length > 1) {
      setAlertAnnouncement(
        `${newlyFailed.length} WebUntis-Einträge konnten nicht gesendet werden.`,
      );
    }

    if (prev.itemCount > 0 && items.length === 0) {
      if (prev.pendingOrProcessingCount > 0 && !prev.clearingFailed) {
        setStatusAnnouncement(
          'WebUntis-Synchronisation abgeschlossen. Keine ausstehenden oder fehlgeschlagenen WebUntis-Einträge.',
        );
      } else {
        setStatusAnnouncement('Keine ausstehenden oder fehlgeschlagenen WebUntis-Einträge.');
      }
    } else if (
      prev.pendingOrProcessingCount > 0 &&
      pendingOrProcessingCount === 0 &&
      !retryingAll &&
      !clearingFailed &&
      busyIds.size === 0 &&
      newlyFailed.length === 0
    ) {
      setStatusAnnouncement(
        failedItems.length === 1
          ? 'WebUntis-Synchronisation abgeschlossen. 1 fehlgeschlagener Eintrag verbleibt.'
          : `WebUntis-Synchronisation abgeschlossen. ${failedItems.length} fehlgeschlagene Einträge verbleiben.`,
      );
    }

    prevRef.current = current;
  }, [isOpen, retryingAll, clearingFailed, busyItemIds, items]);

  const failedItems = items.filter((item) => item.status === 'failed');
  const failedCount = failedItems.length;
  const hasAuthError = failedItems.some((item) => isWebUntisAuthError(item.lastError));
  const showConnectAction = Boolean(onOpenConnect && (!accountConnected || hasAuthError));
  const bulkBusy = retryingAll || clearingFailed;

  const handleRetryItem = (item: WebUntisOutboxItem, title: string) => {
    setStatusAnnouncement(`WebUntis-Eintrag wird erneut gesendet: ${title}…`);
    onRetryItem(item.id);
  };

  const handleDiscardItem = (item: WebUntisOutboxItem, title: string) => {
    setStatusAnnouncement(`WebUntis-Eintrag wird verworfen: ${title}…`);
    onDiscardItem(item.id);
  };

  const handleRetryAll = () => {
    setStatusAnnouncement('Alle fehlgeschlagenen WebUntis-Einträge werden erneut gesendet…');
    onRetryAll();
  };

  const handleClearFailed = () => {
    setStatusAnnouncement(
      failedCount === 1
        ? '1 fehlgeschlagener WebUntis-Eintrag wird entfernt…'
        : `${failedCount} fehlgeschlagene WebUntis-Einträge werden entfernt…`,
    );
    onClearFailed();
  };

  return (
    <Drawer
      open={isOpen}
      onClose={onClose}
      labelledBy="webuntis-outbox-drawer-title"
      statusAnnouncement={statusAnnouncement}
      alertAnnouncement={alertAnnouncement}
    >
      {/* Drawer Header */}
      <div className="px-5 py-4 border-b border-hairline flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="webuntis-outbox-drawer-title"
            className="text-lg font-bold text-on-surface tabular-nums"
          >
            WebUntis-Synchronisation ({items.length})
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            Klassenbuch-Spiegelung auf dem Server · Einzeln prüfen oder verwerfen
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="WebUntis-Synchronisation schließen"
          className="focus-ring w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-2 hover:text-on-surface transition shrink-0"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* Entry List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {items.length === 0 ? (
          <div className="py-12 text-center text-sm text-on-surface-variant">
            Keine ausstehenden oder fehlgeschlagenen WebUntis-Einträge.
          </div>
        ) : (
          items.map((item) => {
            const badge = getEventKindBadge(item.eventKind);
            const dateTimeLabel = formatEntryDateTime(item.date, item.time, item.createdAt);
            const deliveryLabel = formatDeliveryModeLabel(item.deliveryMode);
            const primaryTitle = getWebUntisItemTitle(item, badge.label);
            const secondaryParts = [dateTimeLabel || null, item.text || null].filter(Boolean);
            const isFailed = item.status === 'failed';
            const isProcessing = item.status === 'processing';
            const isItemBusy = busyItemIds.has(item.id);
            const itemCanRetry = item.canRetry ?? accountConnected;

            return (
              <article
                key={item.id}
                className={`p-3.5 rounded-xl space-y-2.5 ${
                  isFailed
                    ? 'bg-critical/10 border border-critical/45'
                    : 'bg-surface-0/70 border border-hairline'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-2xs font-semibold ${badge.pillClass}`}
                    >
                      {badge.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-2 text-on-surface-variant border border-hairline">
                      {deliveryLabel}
                    </span>
                  </div>
                  {isFailed ? (
                    <span className="text-2xs font-semibold text-critical-soft tabular-nums shrink-0">
                      Fehlgeschlagen · {item.attempts}/{item.maxAttempts}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDiscardItem(item, primaryTitle)}
                      disabled={isProcessing || isItemBusy || bulkBusy}
                      aria-label={`Eintrag verwerfen: ${primaryTitle}`}
                      title="Eintrag verwerfen"
                      className="focus-ring p-1 rounded-md text-on-surface-variant hover:text-critical-soft transition disabled:opacity-50 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-on-surface truncate">{primaryTitle}</h3>
                  {secondaryParts.length > 0 && (
                    <p className="text-xs text-on-surface-variant tabular-nums mt-0.5 break-words">
                      {secondaryParts.join(' · ')}
                    </p>
                  )}
                </div>

                {isFailed ? (
                  <>
                    <p className="text-xs text-critical-soft flex items-start gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="break-words">
                        {item.lastError || 'Eintrag konnte nicht an WebUntis gesendet werden.'}
                      </span>
                    </p>
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleRetryItem(item, primaryTitle)}
                        disabled={!itemCanRetry || isItemBusy || bulkBusy}
                        title={
                          itemCanRetry
                            ? 'Diesen Eintrag erneut an WebUntis senden'
                            : 'Persönliches WebUntis-Konto erforderlich'
                        }
                        className="pressable focus-ring flex-1 px-3 py-1.5 rounded-lg bg-accent hover:brightness-105 text-on-accent text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                      >
                        {isItemBusy && (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>{isItemBusy ? 'Sende…' : 'Erneut senden'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDiscardItem(item, primaryTitle)}
                        disabled={isItemBusy || bulkBusy}
                        className="pressable focus-ring px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-on-surface-variant hover:text-on-surface border border-hairline text-xs font-medium transition disabled:opacity-50"
                      >
                        Verwerfen
                      </button>
                    </div>
                  </>
                ) : isProcessing ? (
                  <div className="text-2xs text-accent flex items-center gap-1.5 font-medium tabular-nums">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>
                      Wird gesendet… ({item.attempts}/{item.maxAttempts})
                    </span>
                  </div>
                ) : (
                  <div className="text-2xs text-on-surface-variant flex items-center gap-1.5 tabular-nums">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`}
                      aria-hidden="true"
                    />
                    <span>
                      Wartet auf nächsten Versuch
                      {item.attempts > 0 ? ` · ${item.attempts}/${item.maxAttempts}` : ''}
                    </span>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Sticky Drawer Footer */}
      <div className="p-4 border-t border-hairline bg-surface-0/80 space-y-2 safe-bottom">
        <button
          type="button"
          onClick={handleRetryAll}
          disabled={!canRetryAny || bulkBusy || failedCount === 0}
          className="pressable focus-ring w-full py-2.5 px-4 rounded-xl bg-accent hover:brightness-105 text-on-accent text-sm font-bold transition disabled:opacity-50"
        >
          {retryingAll ? 'Sende erneut…' : 'Alle erneut senden'}
        </button>
        {showConnectAction && (
          <button
            type="button"
            onClick={onOpenConnect}
            className="pressable focus-ring w-full py-2.5 px-4 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface border border-hairline text-xs font-semibold transition"
          >
            WebUntis verknüpfen
          </button>
        )}
        {failedCount > 0 && (
          <button
            type="button"
            onClick={handleClearFailed}
            disabled={bulkBusy}
            className="pressable focus-ring w-full py-2 px-4 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-2 text-xs font-medium transition disabled:opacity-50"
          >
            {clearingFailed ? 'Entferne fehlgeschlagene…' : 'Fehlgeschlagene entfernen'}
          </button>
        )}
      </div>
    </Drawer>
  );
}
