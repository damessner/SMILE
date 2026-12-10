/**
 * Shared error classification helpers for offline queueing and inline retry UI.
 * Kept separate from `api.ts` so component tests that mock `../services/api`
 * continue to work without stubbing utility exports.
 */

export const SESSION_EXPIRED_EVENT = 'smile-session-expired';

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  status?: unknown;
  code?: unknown;
}

function asErrorLike(error: unknown): ErrorLike | null {
  if (typeof error !== 'object' || error === null) return null;
  return error as ErrorLike;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** True when the error indicates the browser is offline or cannot reach the server. */
export function isOfflineOrNetworkError(error: unknown): boolean {
  if (isBrowserOffline()) return true;
  const err = asErrorLike(error);
  if (!err) return false;
  if (err.code === 'OFFLINE' || err.code === 'TIMEOUT') return true;
  if (err.status === 0) return true;
  if (error instanceof TypeError) return true;
  if (err.name === 'AbortError') return true;
  if (typeof err.message === 'string') {
    return /failed to fetch|networkerror|load failed|offline|zeitüberschreitung|verbindung/i.test(
      err.message,
    );
  }
  return false;
}

/** True when the server rejected a write because the class conference is locked. */
export function isConferenceLockedError(error: unknown): boolean {
  const err = asErrorLike(error);
  if (!err) return false;
  return err.code === 'CLASS_CONFERENCE_LOCKED' || err.status === 423;
}

/**
 * True when retrying a failed write could succeed (transient network, timeout,
 * 5xx server error, or untyped runtime error). Returns false for permanent
 * client/business rejections such as 400/401/403/404/409/423.
 */
export function isRecoverableMutationError(error: unknown): boolean {
  const err = asErrorLike(error);
  if (!err) return true;
  if (isConferenceLockedError(error)) return false;
  if (err.code === 'CONFLICT') return false;
  if (typeof err.status === 'number') {
    if (err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500) {
      return true;
    }
    if (err.status >= 400 && err.status < 500) {
      return false;
    }
  }
  return true;
}
