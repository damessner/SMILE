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
const PASSIVE_REFRESH_COOLDOWN_MS = 5_000;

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

  const sessionEpochRef = useRef(0);
  const inFlightRef = useRef<Promise<WebUntisOutboxResponse | null> | null>(null);
  const trailingRefreshPromiseRef = useRef<Promise<WebUntisOutboxResponse | null> | null>(null);
  const lastPassiveRefreshAtRef = useRef<number | null>(null);
  const outboxRef = useRef<WebUntisOutboxResponse | null>(null);
  outboxRef.current = outbox;

  const isEligible = Boolean(
    currentUser &&
      !currentUser.mustChangePassword &&
      currentUser.role !== 'pupil' &&
      !currentUser.viewAs,
  );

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
    sessionEpochRef.current += 1;
    inFlightRef.current = null;
    trailingRefreshPromiseRef.current = null;
    lastPassiveRefreshAtRef.current = null;

    if (!isEligible || !userId) {
      setOutbox(null);
      setAccountStatus(null);
      setRetrying(false);
      return;
    }

    setOutbox(null);
    setAccountStatus(null);
    setRetrying(false);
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
      sessionEpochRef.current += 1;
      inFlightRef.current = null;
      trailingRefreshPromiseRef.current = null;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      window.clearInterval(intervalId);
    };
  }, [userId, isEligible, executeRefresh]);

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
