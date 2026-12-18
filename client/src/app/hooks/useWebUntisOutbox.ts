import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getWebUntisAccount,
  getWebUntisOutbox,
  retryWebUntisOutbox,
  type WebUntisAccountStatus,
  type WebUntisOutboxResponse,
} from '../../services/api';
import type { User } from '../../types';

const POLL_INTERVAL_MS = 60_000;
const RETRY_POLL_INTERVAL_MS = 1_500;
const RETRY_POLL_MAX_ATTEMPTS = 10;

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
  refresh: () => Promise<WebUntisOutboxResponse | null>;
  retryOutbox: () => Promise<void>;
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
      return;
    }

    setOutbox(null);
    setAccountStatus(null);
    setRetrying(false);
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

  const handleAccountConnected = useCallback(async () => {
    const previousFailed = outboxRef.current?.failedCount ?? 0;
    const latest = await refresh();
    const failedCount = latest?.failedCount ?? previousFailed;
    if (failedCount > 0) {
      await retryOutbox();
    }
  }, [refresh, retryOutbox]);

  const handleAccountDisconnected = useCallback(async () => {
    await refresh();
  }, [refresh]);

  return {
    outbox,
    accountStatus,
    retrying,
    refresh,
    retryOutbox,
    handleAccountConnected,
    handleAccountDisconnected,
  };
}
