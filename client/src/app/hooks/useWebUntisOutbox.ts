import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearFailedWebUntisOutbox,
  discardWebUntisOutboxItem,
  getWebUntisAccount,
  getWebUntisOutbox,
  retryWebUntisOutbox,
  retryWebUntisOutboxItem,
  type WebUntisAccountStatus,
  type WebUntisOutboxItem,
  type WebUntisOutboxResponse,
} from '../../services/api';
import type { User } from '../../types';

const POLL_INTERVAL_MS = 60_000;
const RETRY_POLL_INTERVAL_MS = 1_500;
const RETRY_POLL_MAX_ATTEMPTS = 10;
const PASSIVE_REFRESH_COOLDOWN_MS = 5_000;

/** Dispatched on `window` whenever the teacher connects or disconnects their WebUntis account. */
export const WEBUNTIS_ACCOUNT_CHANGED_EVENT = 'smile:webuntis-account-changed';

function isDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState === 'visible';
}

function isNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

const AUTH_ERROR_PATTERN =
  /webuntis_auth_failed|webuntis_not_connected|nicht verknüpft|kein persönliches webuntis-konto|passwort|zugangsdaten|anmeldung|authentifiz|ungültig|abgelaufen|unauthorized|forbidden|\b401\b|\b403\b/i;

/** Returns true when an outbox `lastError` indicates missing or expired WebUntis credentials. */
export function isWebUntisAuthError(lastError?: string | null): boolean {
  if (!lastError) return false;
  return AUTH_ERROR_PATTERN.test(lastError);
}

function areOutboxItemsEqual(a: WebUntisOutboxItem, b: WebUntisOutboxItem): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.status === b.status &&
    a.attempts === b.attempts &&
    a.maxAttempts === b.maxAttempts &&
    a.lastError === b.lastError &&
    a.nextAttemptAt === b.nextAttemptAt &&
    a.createdAt === b.createdAt &&
    a.date === b.date &&
    a.time === b.time &&
    a.eventKind === b.eventKind &&
    a.text === b.text &&
    a.pupilName === b.pupilName &&
    a.className === b.className &&
    a.canRetry === b.canRetry &&
    a.deliveryMode === b.deliveryMode
  );
}

function areOutboxResponsesEqual(
  prev: WebUntisOutboxResponse | null,
  next: WebUntisOutboxResponse,
): boolean {
  if (prev === next) return true;
  if (!prev) return false;
  if (
    prev.pendingCount !== next.pendingCount ||
    prev.failedCount !== next.failedCount ||
    prev.canRetryAny !== next.canRetryAny ||
    prev.serviceAccountAvailable !== next.serviceAccountAvailable
  ) {
    return false;
  }
  if (!Array.isArray(prev.items) || !Array.isArray(next.items)) {
    return prev.items === next.items;
  }
  if (prev.items.length !== next.items.length) {
    return false;
  }
  for (let i = 0; i < prev.items.length; i += 1) {
    if (!areOutboxItemsEqual(prev.items[i]!, next.items[i]!)) {
      return false;
    }
  }
  return true;
}

function areAccountStatusesEqual(
  prev: WebUntisAccountStatus | null,
  next: WebUntisAccountStatus,
): boolean {
  if (prev === next) return true;
  if (!prev) return false;
  if (prev.connected !== next.connected) return false;
  const prevAccount = prev.account;
  const nextAccount = next.account;
  if (prevAccount === nextAccount) return true;
  if (!prevAccount || !nextAccount) return false;
  return (
    prevAccount.username === nextAccount.username &&
    prevAccount.teacherShort === nextAccount.teacherShort &&
    prevAccount.school === nextAccount.school &&
    prevAccount.server === nextAccount.server &&
    prevAccount.authMethod === nextAccount.authMethod &&
    prevAccount.lastVerifiedAt === nextAccount.lastVerifiedAt
  );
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

  const sessionEpochRef = useRef(0);
  const inFlightRef = useRef<Promise<WebUntisOutboxResponse | null> | null>(null);
  const trailingRefreshPromiseRef = useRef<Promise<WebUntisOutboxResponse | null> | null>(null);
  const lastPassiveRefreshAtRef = useRef<number | null>(null);
  const outboxRef = useRef<WebUntisOutboxResponse | null>(null);
  const accountStatusRef = useRef<WebUntisAccountStatus | null>(null);
  const retryPollTimerRef = useRef<number | null>(null);
  outboxRef.current = outbox;
  accountStatusRef.current = accountStatus;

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

  const runFetchPair = useCallback(
    async (epoch: number): Promise<WebUntisOutboxResponse | null> => {
      const [outboxResult, accountResult] = await Promise.allSettled([
        getWebUntisOutbox(),
        getWebUntisAccount(),
      ]);

      if (epoch !== sessionEpochRef.current) return null;

      let nextOutbox = outboxRef.current;
      if (
        outboxResult.status === 'fulfilled' &&
        outboxResult.value &&
        typeof outboxResult.value.failedCount === 'number'
      ) {
        const incomingOutbox = outboxResult.value;
        nextOutbox = incomingOutbox;
        if (!areOutboxResponsesEqual(outboxRef.current, incomingOutbox)) {
          outboxRef.current = incomingOutbox;
          setOutbox((prev) =>
            areOutboxResponsesEqual(prev, incomingOutbox) ? prev : incomingOutbox,
          );
        }
      }

      if (
        accountResult.status === 'fulfilled' &&
        accountResult.value &&
        typeof accountResult.value.connected === 'boolean'
      ) {
        const incomingAccount = accountResult.value;
        if (!areAccountStatusesEqual(accountStatusRef.current, incomingAccount)) {
          accountStatusRef.current = incomingAccount;
          setAccountStatus((prev) =>
            areAccountStatusesEqual(prev, incomingAccount) ? prev : incomingAccount,
          );
        }
      }

      return nextOutbox;
    },
    [],
  );

  const executeRefresh = useCallback(
    (mode: 'explicit' | 'passive' | 'initial'): Promise<WebUntisOutboxResponse | null> => {
      if (!isEligible) return Promise.resolve(null);

      if (mode !== 'explicit') {
        if (!isDocumentVisible() || !isNavigatorOnline()) {
          return Promise.resolve(outboxRef.current);
        }
        if (inFlightRef.current) {
          return inFlightRef.current;
        }
        if (mode === 'passive') {
          const now = Date.now();
          if (
            lastPassiveRefreshAtRef.current !== null &&
            now - lastPassiveRefreshAtRef.current < PASSIVE_REFRESH_COOLDOWN_MS
          ) {
            return Promise.resolve(outboxRef.current);
          }
          lastPassiveRefreshAtRef.current = now;
        }
      } else if (inFlightRef.current) {
        if (!trailingRefreshPromiseRef.current) {
          const activeEpoch = sessionEpochRef.current;
          const activePromise = inFlightRef.current;
          const trailingPromise = activePromise.then(() => {
            if (trailingRefreshPromiseRef.current === trailingPromise) {
              trailingRefreshPromiseRef.current = null;
            }
            if (activeEpoch !== sessionEpochRef.current || !isEligible) {
              return null;
            }
            return executeRefresh('explicit');
          });
          trailingRefreshPromiseRef.current = trailingPromise;
        }
        return trailingRefreshPromiseRef.current;
      }

      const epoch = sessionEpochRef.current;
      const promise = runFetchPair(epoch).finally(() => {
        if (inFlightRef.current === promise) {
          inFlightRef.current = null;
        }
      });
      inFlightRef.current = promise;
      return promise;
    },
    [isEligible, runFetchPair],
  );

  const refresh = useCallback(
    (): Promise<WebUntisOutboxResponse | null> => executeRefresh('explicit'),
    [executeRefresh],
  );

  const userId = currentUser?.id ?? null;

  // Reset state whenever the signed-in user changes or becomes ineligible.
  useEffect(() => {
    clearRetryPoll();
    sessionEpochRef.current += 1;
    inFlightRef.current = null;
    trailingRefreshPromiseRef.current = null;
    lastPassiveRefreshAtRef.current = null;

    if (!isEligible || !userId) {
      outboxRef.current = null;
      accountStatusRef.current = null;
      setOutbox(null);
      setAccountStatus(null);
      setRetrying(false);
      setClearingFailed(false);
      setBusyItemIds(new Set());
      return;
    }

    outboxRef.current = null;
    accountStatusRef.current = null;
    setOutbox(null);
    setAccountStatus(null);
    setRetrying(false);
    setClearingFailed(false);
    setBusyItemIds(new Set());
    void executeRefresh('initial');

    const onFocus = () => {
      void executeRefresh('passive');
    };
    const onVisibilityChange = () => {
      if (isDocumentVisible()) {
        void executeRefresh('passive');
      }
    };
    const onOnline = () => {
      void executeRefresh('passive');
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);
    const intervalId = window.setInterval(() => {
      void executeRefresh('passive');
    }, POLL_INTERVAL_MS);

    return () => {
      clearRetryPoll();
      sessionEpochRef.current += 1;
      inFlightRef.current = null;
      trailingRefreshPromiseRef.current = null;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      window.clearInterval(intervalId);
    };
  }, [userId, isEligible, executeRefresh, clearRetryPoll]);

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
