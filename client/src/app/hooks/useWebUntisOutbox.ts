import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearFailedWebUntisOutbox,
  discardWebUntisOutboxItem,
  getWebUntisAccount,
  getWebUntisOutbox,
  retryWebUntisOutbox,
  retryWebUntisOutboxItem,
  type WebUntisAccountStatus,
  type WebUntisOutboxResponse,
} from '../../services/api';
import type { User } from '../../types';

const POLL_INTERVAL_MS = 60_000;
const RETRY_POLL_INTERVAL_MS = 1_500;
const RETRY_POLL_MAX_ATTEMPTS = 10;

/** Dispatched on `window` whenever the teacher connects or disconnects their WebUntis account. */
export const WEBUNTIS_ACCOUNT_CHANGED_EVENT = 'smile:webuntis-account-changed';

const AUTH_ERROR_PATTERN =
  /webuntis_auth_failed|webuntis_not_connected|nicht verknüpft|kein persönliches webuntis-konto|passwort|zugangsdaten|anmeldung|authentifiz|ungültig|abgelaufen|unauthorized|forbidden|\b401\b|\b403\b/i;

/** Returns true when an outbox `lastError` indicates missing or expired WebUntis credentials. */
export function isWebUntisAuthError(lastError?: string | null): boolean {
  if (!lastError) return false;
  return AUTH_ERROR_PATTERN.test(lastError);
}

interface ToastLike {
  success: (message: string) => void;
  error: (message: string) => void;
  info?: (message: string) => void;
}

export interface UseWebUntisOutboxResult {
  outbox: WebUntisOutboxResponse | null;
  accountStatus: WebUntisAccountStatus | null;
  retrying: boolean;
  clearingFailed: boolean;
  busyItemIds: ReadonlySet<string>;
  refresh: () => Promise<WebUntisOutboxResponse | null>;
  retryOutbox: () => Promise<void>;
  retryItem: (id: string) => Promise<void>;
  discardItem: (id: string) => Promise<void>;
  clearFailed: () => Promise<void>;
  handleAccountConnected: () => Promise<void>;
  handleAccountDisconnected: () => Promise<void>;
}

/**
 * Shell-level WebUntis outbox & account status poller.
 *
 * Active only for signed-in non-pupil users outside read-only `viewAs` sessions
 * and mandatory password-change gates. Polls on login, window focus, and every
 * 60 seconds so teachers see failed class-register mirrors even while the full
 * WebUntis tab stays hidden.
 */
export function useWebUntisOutbox(
  currentUser: User | null,
  toast?: ToastLike,
): UseWebUntisOutboxResult {
  const [outbox, setOutbox] = useState<WebUntisOutboxResponse | null>(null);
  const [accountStatus, setAccountStatus] = useState<WebUntisAccountStatus | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [clearingFailed, setClearingFailed] = useState(false);
  const [busyItemIds, setBusyItemIds] = useState<Set<string>>(() => new Set());

  const reqIdRef = useRef(0);
  const outboxRef = useRef<WebUntisOutboxResponse | null>(null);
  const retryPollTimerRef = useRef<number | null>(null);
  outboxRef.current = outbox;

  const clearRetryPoll = useCallback(() => {
    if (retryPollTimerRef.current !== null) {
      window.clearTimeout(retryPollTimerRef.current);
      retryPollTimerRef.current = null;
    }
  }, []);

  const isEligible = Boolean(
    currentUser &&
      !currentUser.mustChangePassword &&
      currentUser.role !== 'pupil' &&
      !currentUser.viewAs,
  );

  const setItemBusy = useCallback((id: string, busy: boolean) => {
    setBusyItemIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const refresh = useCallback(async (): Promise<WebUntisOutboxResponse | null> => {
    if (!isEligible) return null;
    const reqId = ++reqIdRef.current;

    const [outboxResult, accountResult] = await Promise.allSettled([
      getWebUntisOutbox(),
      getWebUntisAccount(),
    ]);

    if (reqId !== reqIdRef.current) return outboxRef.current;

    let nextOutbox = outboxRef.current;
    if (
      outboxResult.status === 'fulfilled' &&
      outboxResult.value &&
      typeof outboxResult.value.failedCount === 'number'
    ) {
      nextOutbox = outboxResult.value;
      setOutbox(nextOutbox);
    }

    if (
      accountResult.status === 'fulfilled' &&
      accountResult.value &&
      typeof accountResult.value.connected === 'boolean'
    ) {
      setAccountStatus(accountResult.value);
    }

    return nextOutbox;
  }, [isEligible]);

  const userId = currentUser?.id ?? null;

  // Reset state whenever the signed-in user changes or becomes ineligible.
  useEffect(() => {
    reqIdRef.current += 1;
    clearRetryPoll();
    if (!isEligible || !userId) {
      setOutbox(null);
      setAccountStatus(null);
      setRetrying(false);
      setClearingFailed(false);
      setBusyItemIds(new Set());
      return;
    }

    setOutbox(null);
    setAccountStatus(null);
    setRetrying(false);
    setClearingFailed(false);
    setBusyItemIds(new Set());
    void refresh();

    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    const intervalId = window.setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);

    return () => {
      clearRetryPoll();
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [userId, isEligible, refresh, clearRetryPoll]);

  const retryOutbox = useCallback(async () => {
    if (!isEligible) return;
    clearRetryPoll();
    setRetrying(true);
    try {
      const res = await retryWebUntisOutbox();
      const updated = await refresh();
      const requeued = res?.requeued ?? 0;
      const queued = Boolean(res?.queued ?? requeued > 0);
      const pendingCount = updated?.pendingCount ?? 0;
      const remainingFailed = updated?.failedCount ?? 0;

      if (queued) {
        if (pendingCount > 0) {
          const queuedMessage =
            requeued === 1
              ? '1 WebUntis-Eintrag wurde zum erneuten Senden eingereiht.'
              : `${requeued} WebUntis-Einträge wurden zum erneuten Senden eingereiht.`;
          if (toast?.info) {
            toast.info(queuedMessage);
          } else {
            toast?.success(queuedMessage);
          }

          let attempts = 0;
          const scheduleFollowUp = () => {
            retryPollTimerRef.current = window.setTimeout(() => {
              retryPollTimerRef.current = null;
              attempts += 1;
              void refresh().then((next) => {
                if (next && next.pendingCount > 0 && attempts < RETRY_POLL_MAX_ATTEMPTS) {
                  scheduleFollowUp();
                }
              });
            }, RETRY_POLL_INTERVAL_MS);
          };
          scheduleFollowUp();
        } else if (remainingFailed === 0) {
          toast?.success(
            requeued === 1
              ? '1 WebUntis-Eintrag erfolgreich nachgesendet.'
              : `${requeued} WebUntis-Einträge erfolgreich nachgesendet.`,
          );
        } else {
          toast?.error(
            remainingFailed === 1
              ? '1 WebUntis-Eintrag konnte weiterhin nicht gesendet werden.'
              : `${remainingFailed} WebUntis-Einträge konnten weiterhin nicht gesendet werden.`,
          );
        }
      } else if (remainingFailed > 0) {
        toast?.error(
          remainingFailed === 1
            ? '1 WebUntis-Eintrag konnte weiterhin nicht gesendet werden.'
            : `${remainingFailed} WebUntis-Einträge konnten weiterhin nicht gesendet werden.`,
        );
      }
    } catch (err) {
      toast?.error(
        err instanceof Error
          ? err.message
          : 'WebUntis-Einträge konnten nicht erneut gesendet werden.',
      );
    } finally {
      setRetrying(false);
    }
  }, [clearRetryPoll, isEligible, refresh, toast]);

  const retryItem = useCallback(
    async (id: string) => {
      if (!isEligible) return;
      setItemBusy(id, true);
      try {
        const res = await retryWebUntisOutboxItem(id);
        await refresh();
        if ((res?.result?.succeeded ?? 0) > 0) {
          toast?.success('WebUntis-Eintrag erfolgreich nachgesendet.');
        } else if ((res?.result?.failed ?? 0) > 0) {
          toast?.error('WebUntis-Eintrag konnte weiterhin nicht gesendet werden.');
        }
      } catch (err) {
        toast?.error(
          err instanceof Error
            ? err.message
            : 'WebUntis-Eintrag konnte nicht erneut gesendet werden.',
        );
      } finally {
        setItemBusy(id, false);
      }
    },
    [isEligible, refresh, setItemBusy, toast],
  );

  const discardItem = useCallback(
    async (id: string) => {
      if (!isEligible) return;
      setItemBusy(id, true);
      try {
        await discardWebUntisOutboxItem(id);
        await refresh();
        toast?.success('WebUntis-Eintrag verworfen.');
      } catch (err) {
        toast?.error(
          err instanceof Error ? err.message : 'WebUntis-Eintrag konnte nicht verworfen werden.',
        );
      } finally {
        setItemBusy(id, false);
      }
    },
    [isEligible, refresh, setItemBusy, toast],
  );

  const clearFailed = useCallback(async () => {
    if (!isEligible) return;
    setClearingFailed(true);
    try {
      const res = await clearFailedWebUntisOutbox();
      await refresh();
      const deleted = res?.deleted ?? 0;
      if (deleted > 0) {
        toast?.success(
          deleted === 1
            ? '1 fehlgeschlagener WebUntis-Eintrag entfernt.'
            : `${deleted} fehlgeschlagene WebUntis-Einträge entfernt.`,
        );
      }
    } catch (err) {
      toast?.error(
        err instanceof Error
          ? err.message
          : 'Fehlgeschlagene WebUntis-Einträge konnten nicht entfernt werden.',
      );
    } finally {
      setClearingFailed(false);
    }
  }, [isEligible, refresh, toast]);

  const handleAccountConnected = useCallback(async () => {
    window.dispatchEvent(new CustomEvent(WEBUNTIS_ACCOUNT_CHANGED_EVENT, { detail: { connected: true } }));
    const previousFailed = outboxRef.current?.failedCount ?? 0;
    const latest = await refresh();
    const failedCount = latest?.failedCount ?? previousFailed;
    if (failedCount > 0) {
      await retryOutbox();
    }
  }, [refresh, retryOutbox]);

  const handleAccountDisconnected = useCallback(async () => {
    window.dispatchEvent(new CustomEvent(WEBUNTIS_ACCOUNT_CHANGED_EVENT, { detail: { connected: false } }));
    await refresh();
  }, [refresh]);

  return {
    outbox,
    accountStatus,
    retrying,
    clearingFailed,
    busyItemIds,
    refresh,
    retryOutbox,
    retryItem,
    discardItem,
    clearFailed,
    handleAccountConnected,
    handleAccountDisconnected,
  };
}
