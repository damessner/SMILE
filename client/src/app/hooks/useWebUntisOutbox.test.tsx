import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { User } from '../../types';
import {
  isWebUntisAuthError,
  useWebUntisOutbox,
  WEBUNTIS_ACCOUNT_CHANGED_EVENT,
} from './useWebUntisOutbox';

vi.mock('../../services/api', () => ({
  getWebUntisOutbox: vi.fn(),
  getWebUntisAccount: vi.fn(),
  retryWebUntisOutbox: vi.fn(),
  retryWebUntisOutboxItem: vi.fn(),
  discardWebUntisOutboxItem: vi.fn(),
  clearFailedWebUntisOutbox: vi.fn(),
}));

const teacherUser: User = {
  id: 'u-teacher',
  username: 'berger',
  role: 'teacher',
  mustChangePassword: false,
  teacherId: 12,
};

const emptyOutbox: api.WebUntisOutboxResponse = {
  items: [],
  pendingCount: 0,
  failedCount: 0,
};

const failedOutbox: api.WebUntisOutboxResponse = {
  items: [
    {
      id: 'ob-1',
      kind: 'classreg_upsert',
      status: 'failed',
      attempts: 1,
      maxAttempts: 8,
      lastError: 'Die Lehrkraft hat kein persönliches WebUntis-Konto (mehr) verknüpft.',
      nextAttemptAt: '2026-12-11T10:00:00Z',
      createdAt: '2026-12-11T09:55:00Z',
      date: '2026-12-11',
      time: '09:55',
      eventKind: 'timeout',
      text: '[Time-Out] Arbeitsblatt',
    },
  ],
  pendingCount: 0,
  failedCount: 1,
};

describe('isWebUntisAuthError', () => {
  it('detects missing connection and authentication errors', () => {
    expect(isWebUntisAuthError('Die Lehrkraft hat kein persönliches WebUntis-Konto (mehr) verknüpft.')).toBe(true);
    expect(isWebUntisAuthError('WEBUNTIS_AUTH_FAILED: Ungültiges Passwort')).toBe(true);
    expect(isWebUntisAuthError('HTTP 401 Unauthorized')).toBe(true);
    expect(isWebUntisAuthError('WebUntis ist vorübergehend nicht erreichbar (502)')).toBe(false);
    expect(isWebUntisAuthError(null)).toBe(false);
  });
});

describe('useWebUntisOutbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue(emptyOutbox);
    vi.mocked(api.getWebUntisAccount).mockResolvedValue({ connected: true });
    vi.mocked(api.retryWebUntisOutbox).mockResolvedValue({
      success: true,
      queued: true,
      requeued: 1,
    });
    vi.mocked(api.retryWebUntisOutboxItem).mockResolvedValue({
      success: true,
      requeued: 1,
      result: { processed: 1, succeeded: 1, retried: 0, failed: 0 },
    });
    vi.mocked(api.discardWebUntisOutboxItem).mockResolvedValue({
      success: true,
      deleted: 1,
    });
    vi.mocked(api.clearFailedWebUntisOutbox).mockResolvedValue({
      success: true,
      deleted: 2,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls on login, window focus, and 60s interval for non-pupil users', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useWebUntisOutbox(teacherUser));

    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);
    expect(result.current.accountStatus?.connected).toBe(true);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(2);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(3);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(3);

    unmount();
  });

  it('does not poll for pupil, viewAs, or mustChangePassword users', async () => {
    const pupilUser: User = { ...teacherUser, id: 'u-pupil', role: 'pupil' };
    const viewAsUser: User = { ...teacherUser, viewAs: true };
    const passwordUser: User = { ...teacherUser, mustChangePassword: true };

    renderHook(() => useWebUntisOutbox(pupilUser));
    renderHook(() => useWebUntisOutbox(viewAsUser));
    renderHook(() => useWebUntisOutbox(passwordUser));
    renderHook(() => useWebUntisOutbox(null));

    await Promise.resolve();
    expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
    expect(api.getWebUntisAccount).not.toHaveBeenCalled();
  });

  it('refreshes account status and automatically retries failed outbox items after account connect', async () => {
    const toast = { success: vi.fn(), error: vi.fn() };
    vi.mocked(api.getWebUntisOutbox)
      .mockResolvedValueOnce(failedOutbox)
      .mockResolvedValueOnce(failedOutbox)
      .mockResolvedValueOnce(emptyOutbox);
    vi.mocked(api.getWebUntisAccount)
      .mockResolvedValueOnce({ connected: false })
      .mockResolvedValueOnce({ connected: true })
      .mockResolvedValueOnce({ connected: true });

    const { result } = renderHook(() => useWebUntisOutbox(teacherUser, toast));

    await waitFor(() => expect(result.current.outbox?.failedCount).toBe(1));
    expect(result.current.accountStatus?.connected).toBe(false);

    await act(async () => {
      await result.current.handleAccountConnected();
    });

    expect(api.retryWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(result.current.outbox?.failedCount).toBe(0);
    expect(result.current.accountStatus?.connected).toBe(true);
    expect(toast.success).toHaveBeenCalledWith('1 WebUntis-Eintrag erfolgreich nachgesendet.');
  });

  it('clears state when user logs out', async () => {
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue(failedOutbox);
    const { result, rerender } = renderHook(({ user }) => useWebUntisOutbox(user), {
      initialProps: { user: teacherUser as User | null },
    });

    await waitFor(() => expect(result.current.outbox?.failedCount).toBe(1));

    rerender({ user: null });
    expect(result.current.outbox).toBeNull();
    expect(result.current.accountStatus).toBeNull();
  });

  it('reports queued retries and polls until pendingCount reaches 0', async () => {
    vi.useFakeTimers();
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const pendingOutbox: api.WebUntisOutboxResponse = {
      items: [
        {
          ...failedOutbox.items[0]!,
          status: 'pending',
          lastError: null,
        },
      ],
      pendingCount: 1,
      failedCount: 0,
    };

    vi.mocked(api.getWebUntisOutbox)
      .mockResolvedValueOnce(failedOutbox)
      .mockResolvedValueOnce(pendingOutbox)
      .mockResolvedValueOnce(pendingOutbox)
      .mockResolvedValueOnce(emptyOutbox);
    vi.mocked(api.retryWebUntisOutbox).mockResolvedValueOnce({
      success: true,
      queued: true,
      requeued: 1,
    });

    const { result, unmount } = renderHook(() => useWebUntisOutbox(teacherUser, toast));

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.outbox?.failedCount).toBe(1);

    await act(async () => {
      await result.current.retryOutbox();
    });

    expect(api.retryWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith('1 WebUntis-Eintrag wurde zum erneuten Senden eingereiht.');
    expect(result.current.outbox?.pendingCount).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1_500);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(3);
    expect(result.current.outbox?.pendingCount).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1_500);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(4);
    expect(result.current.outbox?.pendingCount).toBe(0);

    // No further short follow-up polls once pendingCount reaches 0
    await act(async () => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(4);

    unmount();
  });

  it('supports per-item retry, per-item discard, bulk clearFailed, and dispatches account-changed event', async () => {
    const toast = { success: vi.fn(), error: vi.fn() };
    const eventListener = vi.fn();
    window.addEventListener(WEBUNTIS_ACCOUNT_CHANGED_EVENT, eventListener);
    vi.mocked(api.getWebUntisOutbox).mockResolvedValue(failedOutbox);

    const { result } = renderHook(() => useWebUntisOutbox(teacherUser, toast));
    await waitFor(() => expect(result.current.outbox?.failedCount).toBe(1));

    await act(async () => {
      await result.current.retryItem('ob-1');
    });
    expect(api.retryWebUntisOutboxItem).toHaveBeenCalledWith('ob-1');
    expect(toast.success).toHaveBeenCalledWith('WebUntis-Eintrag erfolgreich nachgesendet.');

    await act(async () => {
      await result.current.discardItem('ob-1');
    });
    expect(api.discardWebUntisOutboxItem).toHaveBeenCalledWith('ob-1');
    expect(toast.success).toHaveBeenCalledWith('WebUntis-Eintrag verworfen.');

    await act(async () => {
      await result.current.clearFailed();
    });
    expect(api.clearFailedWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('2 fehlgeschlagene WebUntis-Einträge entfernt.');

    await act(async () => {
      await result.current.handleAccountConnected();
    });
    expect(eventListener).toHaveBeenCalledTimes(1);
    window.removeEventListener(WEBUNTIS_ACCOUNT_CHANGED_EVENT, eventListener);
  });
});
