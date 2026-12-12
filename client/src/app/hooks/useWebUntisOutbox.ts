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
  outboxRef.current = outbox;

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
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [userId, isEligible, refresh]);

  const retryOutbox = useCallback(async () => {
    if (!isEligible) return;
    setRetrying(true);
    try {
      const res = await retryWebUntisOutbox();
      const updated = await refresh();
      const remainingFailed = updated?.failedCount ?? res?.result?.failed ?? 0;
      const succeeded = res?.result?.succeeded ?? 0;
      if (remainingFailed === 0 && succeeded > 0) {
        toast?.success(
          succeeded === 1
            ? '1 WebUntis-Eintrag erfolgreich nachgesendet.'
            : `${succeeded} WebUntis-Einträge erfolgreich nachgesendet.`,
        );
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
  }, [isEligible, refresh, toast]);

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
