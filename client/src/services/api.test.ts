import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiFetch,
  applyClassDefault,
  batchUpdateItems,
  changePassword,
  getClasses,
  getStatistics,
  getYellowCardAlerts,
  login,
  logout,
  saveEvaluationComment,
  SESSION_EXPIRED_EVENT,
} from './api';

function response(status: number, body: unknown): Response {
  const mockedResponse = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    clone: () => mockedResponse,
  };
  return mockedResponse as Response;
}

describe('API session and alert errors', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let sessionExpired: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    sessionExpired = vi.fn();
    window.addEventListener('smile-session-expired', sessionExpired);
  });

  afterEach(() => {
    window.removeEventListener('smile-session-expired', sessionExpired);
    vi.unstubAllGlobals();
  });

  it('preserves alert-load failures instead of displaying an empty alert list', async () => {
    fetchMock.mockResolvedValue(response(503, { error: 'Service unavailable' }));

    await expect(getYellowCardAlerts()).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      message: 'Service unavailable',
    });
  });

  it('broadcasts a central session-expired event for protected API 401 responses', async () => {
    fetchMock.mockResolvedValue(response(401, { error: 'Nicht authentifiziert' }));

    await expect(getClasses()).rejects.toBeInstanceOf(ApiError);
    expect(sessionExpired).toHaveBeenCalledTimes(1);
  });

  it('does not interpret invalid login credentials as an expired session', async () => {
    fetchMock.mockResolvedValue(response(401, { error: 'Ungültige Zugangsdaten.' }));

    await expect(login('teacher', 'wrong password')).rejects.toBeInstanceOf(ApiError);
    expect(sessionExpired).not.toHaveBeenCalled();
  });

  it('does not expire the session for an incorrect current password', async () => {
    const sessionExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, sessionExpired);
    fetchMock.mockResolvedValue(
      response(401, {
        error: 'Das aktuelle Passwort ist nicht korrekt.',
        code: 'INVALID_CURRENT_PASSWORD',
      }),
    );

    await expect(
      changePassword('synthetic-wrong-password', 'SyntheticNewPassword123'),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CURRENT_PASSWORD' });

    expect(sessionExpired).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_EXPIRED_EVENT, sessionExpired);
  });

  it('expires the local session when the server requires a reset before data access', async () => {
    const sessionExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, sessionExpired);
    fetchMock.mockResolvedValue(
      response(403, {
        error: 'Bitte setzen Sie zuerst ein neues Passwort.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      }),
    );

    await expect(getClasses()).rejects.toMatchObject({
      status: 403,
      code: 'PASSWORD_CHANGE_REQUIRED',
    });

    expect(sessionExpired).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_EXPIRED_EVENT, sessionExpired);
  });

  it('reports a refused logout instead of pretending the session ended', async () => {
    // A restore holds the write gate with 503, and the global limiter answers 429. The
    // httpOnly cookie is still valid in both cases, so a "successful" logout would leave
    // the account signed in on a shared staff device while showing the login screen.
    fetchMock.mockResolvedValue(
      response(503, { error: 'Wiederherstellung läuft.', code: 'RESTORE_IN_PROGRESS' }),
    );

    await expect(logout()).rejects.toMatchObject({ status: 503 });
  });

  it('ends the local session when the account was deactivated', async () => {
    fetchMock.mockResolvedValue(
      response(403, {
        error: 'Dieses Konto wurde deaktiviert.',
        code: 'ACCOUNT_DEACTIVATED',
      }),
    );

    await expect(getClasses()).rejects.toBeInstanceOf(ApiError);
    expect(sessionExpired).toHaveBeenCalledTimes(1);
  });

  it('keeps the session for a read-only "view as" refusal', async () => {
    fetchMock.mockResolvedValue(
      response(403, {
        error: 'Ansicht als Lehrkraft ist schreibgeschützt.',
        code: 'VIEW_AS_READ_ONLY',
      }),
    );

    await expect(getClasses()).rejects.toBeInstanceOf(ApiError);
    expect(sessionExpired).not.toHaveBeenCalled();
  });

  it('preserves current rating data from an HTTP optimistic-concurrency conflict', async () => {
    fetchMock.mockResolvedValue(
      response(409, {
        error: 'Bewertung wurde zwischenzeitlich geändert.',
        code: 'CONFLICT',
        evaluationId: 'eval-1',
        pupilId: 1,
        itemKey: 'org_1',
        subjectCode: 'M',
        currentRating: 'sad',
        currentVersion: 9,
      }),
    );

    await expect(
      batchUpdateItems(1, 3, 'M', [
        { criterionId: 'criterion-1', itemKey: 'org_1', rating: 'smile', version: 7 },
      ]),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'CONFLICT',
      details: {
        evaluationId: 'eval-1',
        pupilId: 1,
        itemKey: 'org_1',
        subjectCode: 'M',
        currentRating: 'sad',
        currentVersion: 9,
      },
    });
    const requestOptions = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(requestOptions.body)).items[0].version).toBe(7);
  });

  it('makes whole-class default application explicitly acknowledge overwriting ratings', async () => {
    fetchMock.mockResolvedValue(response(200, { success: true }));

    await applyClassDefault(1, 'D');

    const requestOptions = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(requestOptions.body))).toMatchObject({ forceOverwrite: true });
  });

  it('surfaces the class-conference lock code when a comment autosave is rejected', async () => {
    // The autosave path must expose the server's structured rejection
    // (CLASS_CONFERENCE_LOCKED) instead of a bare status code, so callers can
    // tell the teacher the class is locked rather than asking for a retry that
    // can never succeed.
    fetchMock.mockResolvedValue(
      response(423, {
        error: 'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht geändert werden.',
        code: 'CLASS_CONFERENCE_LOCKED',
      }),
    );

    await expect(saveEvaluationComment(1, 501, 'D', 'Beschlussbegründung')).rejects.toMatchObject({
      name: 'ApiError',
      status: 423,
      code: 'CLASS_CONFERENCE_LOCKED',
    });
  });

  it('wraps non-timeout fetch network rejections into a German ApiError with NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(getClasses()).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Server nicht erreichbar. Bitte später erneut versuchen.',
    });
  });

  it('preserves caller-triggered abort signals without wrapping them as NETWORK_ERROR or TIMEOUT', async () => {
    const callerController = new AbortController();
    const abortErr = new DOMException('The operation was aborted.', 'AbortError');
    callerController.abort();
    fetchMock.mockRejectedValue(abortErr);

    await expect(apiFetch('/classes', { signal: callerController.signal })).rejects.toBe(abortErr);
  });

  it('retries idempotent GET requests up to two times with exponential backoff on network errors', async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(response(200, [{ id: 1, name: '3a' }]));

      const promise = getClasses();
      await vi.advanceTimersByTimeAsync(200);
      await vi.advanceTimersByTimeAsync(400);

      await expect(promise).resolves.toEqual([{ id: 1, name: '3a' }]);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not auto-retry authentication mutations on network errors', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(login('teacher', 'secret')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'NETWORK_ERROR',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails fast with OFFLINE when navigator.onLine is false', async () => {
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
      writable: true,
    });
    try {
      await expect(getClasses()).rejects.toMatchObject({
        name: 'ApiError',
        status: 0,
        code: 'OFFLINE',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'onLine', {
        value: true,
        configurable: true,
        writable: true,
      });
    }
  });

  it('requests statistics overview with includeEvaluations=false by default and supports opt-in', async () => {
    fetchMock.mockResolvedValue(response(200, { classes: [] }));

    await getStatistics('all');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/statistics/overview?classId=all&includeEvaluations=false',
    );

    await getStatistics(10, { startDate: '2026-10-01', endDate: '2026-10-31' });
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/statistics/overview?classId=10&startDate=2026-10-01&endDate=2026-10-31&includeEvaluations=false',
    );

    await getStatistics(10, { includeEvaluations: true });
    expect(fetchMock.mock.calls[2][0]).toBe('/api/statistics/overview?classId=10');
  });
});
