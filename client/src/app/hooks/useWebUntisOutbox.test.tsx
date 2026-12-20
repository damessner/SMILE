import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { User } from '../../types';
import {
  isWebUntisAuthError,
  type UseWebUntisOutboxResult,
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

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

function setNavigatorOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: online,
  });
}

function makeRichOutbox(): api.WebUntisOutboxResponse {
  return {
    items: [
      {
        id: 'ob-1',
        kind: 'classreg_upsert',
        status: 'failed',
        attempts: 2,
        maxAttempts: 8,
        lastError: 'Temporärer Fehler',
        nextAttemptAt: '2026-12-11T10:00:00Z',
        createdAt: '2026-12-11T09:55:00Z',
        date: '2026-12-11',
        time: '09:55',
        eventKind: 'timeout',
        text: '[Time-Out] Arbeitsblatt',
        pupilName: 'Max Mustermann',
        className: '2a',
        canRetry: true,
        deliveryMode: 'personal',
      },
    ],
    pendingCount: 0,
    failedCount: 1,
    canRetryAny: true,
    serviceAccountAvailable: false,
  };
}

function makeConnectedAccount(): api.WebUntisAccountStatus {
  return {
    connected: true,
    account: {
      username: 'berger',
      teacherShort: 'BER',
      school: 'ms-test',
      server: 'demo.webuntis.com',
      authMethod: 'password',
      lastVerifiedAt: '2026-12-11T08:00:00Z',
    },
  };
}

function OutboxHost({
  user,
  onRender,
}: {
  user: User | null;
  onRender: (value: UseWebUntisOutboxResult) => void;
}) {
  const state = useWebUntisOutbox(user);
  onRender(state);
  return null;
}

describe('useWebUntisOutbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setDocumentVisibility('visible');
    setNavigatorOnline(true);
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
    setDocumentVisibility('visible');
    setNavigatorOnline(true);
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

  it('pauses 60s polling while document is hidden and refreshes when visible again', async () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useWebUntisOutbox(teacherUser));

    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    setDocumentVisibility('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(180_000);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    setDocumentVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(2);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(2);

    unmount();
  });

  it('skips polling while offline and refreshes once when online while visible', async () => {
    vi.useFakeTimers();
    setNavigatorOnline(false);
    const { unmount } = renderHook(() => useWebUntisOutbox(teacherUser));

    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
    expect(api.getWebUntisAccount).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      vi.advanceTimersByTime(120_000);
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).not.toHaveBeenCalled();
    expect(api.getWebUntisAccount).not.toHaveBeenCalled();

    setNavigatorOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('coalesces back-to-back focus and visibilitychange bursts within cooldown and while in flight', async () => {
    vi.useFakeTimers();
    let resolveOutbox!: (val: api.WebUntisOutboxResponse) => void;
    let resolveAccount!: (val: api.WebUntisAccountStatus) => void;

    const { unmount } = renderHook(() => useWebUntisOutbox(teacherUser));
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(api.getWebUntisOutbox).mockClear();
    vi.mocked(api.getWebUntisAccount).mockClear();

    // First test in-flight coalescing across focus + visibilitychange + online
    vi.mocked(api.getWebUntisOutbox).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOutbox = resolve;
        }),
    );
    vi.mocked(api.getWebUntisAccount).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAccount = resolve;
        }),
    );

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveOutbox(emptyOutbox);
      resolveAccount({ connected: true });
      await Promise.resolve();
    });

    // Back-to-back passive events within cooldown window should not re-fetch
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('bypasses passive cooldown for retryOutbox, handleAccountConnected, handleAccountDisconnected, and manual refresh', async () => {
    vi.useFakeTimers();
    const toast = { success: vi.fn(), error: vi.fn() };
    vi.mocked(api.getWebUntisOutbox)
      .mockResolvedValueOnce(failedOutbox) // initial mount
      .mockResolvedValueOnce(failedOutbox) // passive focus
      .mockResolvedValueOnce(emptyOutbox) // retryOutbox
      .mockResolvedValueOnce(emptyOutbox) // handleAccountConnected
      .mockResolvedValueOnce(emptyOutbox) // handleAccountDisconnected
      .mockResolvedValueOnce(emptyOutbox); // manual refresh
    vi.mocked(api.getWebUntisAccount)
      .mockResolvedValueOnce({ connected: true }) // initial mount
      .mockResolvedValueOnce({ connected: true }) // passive focus
      .mockResolvedValueOnce({ connected: true }) // retryOutbox
      .mockResolvedValueOnce({ connected: true }) // handleAccountConnected
      .mockResolvedValueOnce({ connected: false }) // handleAccountDisconnected
      .mockResolvedValueOnce({ connected: false }); // manual refresh

    const { result, unmount } = renderHook(() => useWebUntisOutbox(teacherUser, toast));
    await act(async () => {
      await Promise.resolve();
    });

    // Trigger passive focus refresh to arm cooldown
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(2);

    // Immediately call retryOutbox within cooldown
    await act(async () => {
      await result.current.retryOutbox();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(3);
    expect(result.current.outbox?.failedCount).toBe(0);
    expect(toast.success).toHaveBeenCalledWith('1 WebUntis-Eintrag erfolgreich nachgesendet.');

    // Immediately call handleAccountConnected within cooldown
    await act(async () => {
      await result.current.handleAccountConnected();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(4);

    // Immediately call handleAccountDisconnected within cooldown
    await act(async () => {
      await result.current.handleAccountDisconnected();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(5);
    expect(result.current.accountStatus?.connected).toBe(false);

    // Immediately call manual refresh within cooldown
    await act(async () => {
      await result.current.refresh();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(6);

    unmount();
  });

  it('runs one trailing refresh when an explicit refresh starts while a passive refresh is in flight', async () => {
    vi.useFakeTimers();
    let resolvePassiveOutbox!: (val: api.WebUntisOutboxResponse) => void;
    let resolvePassiveAccount!: (val: api.WebUntisAccountStatus) => void;

    const { result, unmount } = renderHook(() => useWebUntisOutbox(teacherUser));
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(api.getWebUntisOutbox).mockClear();
    vi.mocked(api.getWebUntisAccount).mockClear();

    vi.mocked(api.getWebUntisOutbox)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePassiveOutbox = resolve;
          }),
      )
      .mockResolvedValueOnce(emptyOutbox);
    vi.mocked(api.getWebUntisAccount)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePassiveAccount = resolve;
          }),
      )
      .mockResolvedValueOnce({ connected: false });

    // Start a passive refresh that stays in flight
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);

    // Start two explicit refreshes while the passive one is still in flight
    let trailingPromiseA!: Promise<void>;
    let trailingPromiseB!: Promise<api.WebUntisOutboxResponse | null>;
    act(() => {
      trailingPromiseA = result.current.handleAccountDisconnected();
      trailingPromiseB = result.current.refresh();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);

    // Resolve the passive request -> should trigger exactly one trailing refresh
    await act(async () => {
      resolvePassiveOutbox(failedOutbox);
      resolvePassiveAccount({ connected: true });
      await Promise.all([trailingPromiseA, trailingPromiseB]);
    });

    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(2);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(2);
    expect(result.current.outbox?.failedCount).toBe(0);
    expect(result.current.accountStatus?.connected).toBe(false);

    unmount();
  });

  it('produces zero extra renders across 5 unchanged passive polls returning fresh cloned JSON objects', async () => {
    vi.useFakeTimers();
    vi.mocked(api.getWebUntisOutbox).mockImplementation(async () => structuredClone(makeRichOutbox()));
    vi.mocked(api.getWebUntisAccount).mockImplementation(async () =>
      structuredClone(makeConnectedAccount()),
    );

    let renderCount = 0;
    let latestState!: UseWebUntisOutboxResult;

    const { unmount } = render(
      <OutboxHost
        user={teacherUser}
        onRender={(value) => {
          renderCount += 1;
          latestState = value;
        }}
      />,
    );

    // Flush initial fetch
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

    const rendersAfterInitial = renderCount;
    const initialOutboxRef = latestState.outbox;
    const initialAccountRef = latestState.accountStatus;
    expect(initialOutboxRef).not.toBeNull();
    expect(initialAccountRef).not.toBeNull();

    // Poll 1: focus event
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });

    // Poll 2: visibilitychange event after passive cooldown
    await act(async () => {
      vi.advanceTimersByTime(5_000);
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });

    // Poll 3: online event after passive cooldown
    await act(async () => {
      vi.advanceTimersByTime(5_000);
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });

    // Poll 4: first 60s interval tick (50s remaining to reach 60s)
    await act(async () => {
      vi.advanceTimersByTime(50_000);
      await Promise.resolve();
    });

    // Poll 5: second 60s interval tick
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });

    expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(6);
    expect(api.getWebUntisAccount).toHaveBeenCalledTimes(6);
    expect(renderCount - rendersAfterInitial).toBe(0);
    expect(latestState.outbox).toBe(initialOutboxRef);
    expect(latestState.accountStatus).toBe(initialAccountRef);

    unmount();
  });

  it('commits new state and re-renders when any outbox, item, or account field changes', async () => {
    let currentOutbox = makeRichOutbox();
    let currentAccount = makeConnectedAccount();

    vi.mocked(api.getWebUntisOutbox).mockImplementation(async () => structuredClone(currentOutbox));
    vi.mocked(api.getWebUntisAccount).mockImplementation(async () =>
      structuredClone(currentAccount),
    );

    let renderCount = 0;
    let latestState!: UseWebUntisOutboxResult;

    const { unmount } = render(
      <OutboxHost
        user={teacherUser}
        onRender={(value) => {
          renderCount += 1;
          latestState = value;
        }}
      />,
    );

    await waitFor(() => expect(latestState.outbox?.failedCount).toBe(1));

    const outboxMutations: Array<{ label: string; mutate: (base: api.WebUntisOutboxResponse) => void }> = [
      { label: 'failedCount', mutate: (b) => { b.failedCount = 2; } },
      { label: 'pendingCount', mutate: (b) => { b.pendingCount = 1; } },
      { label: 'canRetryAny', mutate: (b) => { b.canRetryAny = false; } },
      { label: 'serviceAccountAvailable', mutate: (b) => { b.serviceAccountAvailable = true; } },
      { label: 'items.length', mutate: (b) => { b.items.push({ ...b.items[0]!, id: 'ob-2' }); } },
      { label: 'item.id', mutate: (b) => { b.items[0]!.id = 'ob-99'; } },
      { label: 'item.kind', mutate: (b) => { b.items[0]!.kind = 'absence_upsert'; } },
      { label: 'item.status', mutate: (b) => { b.items[0]!.status = 'pending'; } },
      { label: 'item.attempts', mutate: (b) => { b.items[0]!.attempts = 3; } },
      { label: 'item.maxAttempts', mutate: (b) => { b.items[0]!.maxAttempts = 10; } },
      { label: 'item.lastError', mutate: (b) => { b.items[0]!.lastError = 'Neuer Fehler'; } },
      { label: 'item.nextAttemptAt', mutate: (b) => { b.items[0]!.nextAttemptAt = '2026-12-11T10:05:00Z'; } },
      { label: 'item.createdAt', mutate: (b) => { b.items[0]!.createdAt = '2026-12-11T09:56:00Z'; } },
      { label: 'item.date', mutate: (b) => { b.items[0]!.date = '2026-12-12'; } },
      { label: 'item.time', mutate: (b) => { b.items[0]!.time = '10:00'; } },
      { label: 'item.eventKind', mutate: (b) => { b.items[0]!.eventKind = 'note'; } },
      { label: 'item.text', mutate: (b) => { b.items[0]!.text = 'Geänderter Text'; } },
      { label: 'item.pupilName', mutate: (b) => { b.items[0]!.pupilName = 'Erika Musterfrau'; } },
      { label: 'item.className', mutate: (b) => { b.items[0]!.className = '3b'; } },
      { label: 'item.canRetry', mutate: (b) => { b.items[0]!.canRetry = false; } },
      { label: 'item.deliveryMode', mutate: (b) => { b.items[0]!.deliveryMode = 'service'; } },
    ];

    for (const { label, mutate } of outboxMutations) {
      const next = makeRichOutbox();
      mutate(next);
      currentOutbox = next;
      const rendersBefore = renderCount;
      const prevOutboxRef = latestState.outbox;
      const prevAccountRef = latestState.accountStatus;

      await act(async () => {
        await latestState.refresh();
      });

      expect(renderCount, `expected render on outbox mutation: ${label}`).toBeGreaterThan(rendersBefore);
      expect(latestState.outbox, `expected new outbox ref on mutation: ${label}`).not.toBe(prevOutboxRef);
      expect(latestState.accountStatus, `expected preserved account ref on outbox mutation: ${label}`).toBe(
        prevAccountRef,
      );

      // Reset back to baseline for next field mutation
      currentOutbox = makeRichOutbox();
      await act(async () => {
        await latestState.refresh();
      });
    }

    const accountMutations: Array<{ label: string; mutate: (base: api.WebUntisAccountStatus) => void }> = [
      { label: 'connected', mutate: (a) => { a.connected = false; } },
      { label: 'account removed', mutate: (a) => { delete a.account; } },
      { label: 'account.username', mutate: (a) => { a.account!.username = 'huber'; } },
      { label: 'account.teacherShort', mutate: (a) => { a.account!.teacherShort = 'HUB'; } },
      { label: 'account.school', mutate: (a) => { a.account!.school = 'ms-other'; } },
      { label: 'account.server', mutate: (a) => { a.account!.server = 'other.webuntis.com'; } },
      { label: 'account.authMethod', mutate: (a) => { a.account!.authMethod = 'app_secret'; } },
      { label: 'account.lastVerifiedAt', mutate: (a) => { a.account!.lastVerifiedAt = '2026-12-12T08:00:00Z'; } },
    ];

    for (const { label, mutate } of accountMutations) {
      const next = makeConnectedAccount();
      mutate(next);
      currentAccount = next;
      const rendersBefore = renderCount;
      const prevOutboxRef = latestState.outbox;
      const prevAccountRef = latestState.accountStatus;

      await act(async () => {
        await latestState.refresh();
      });

      expect(renderCount, `expected render on account mutation: ${label}`).toBeGreaterThan(rendersBefore);
      expect(latestState.accountStatus, `expected new account ref on mutation: ${label}`).not.toBe(
        prevAccountRef,
      );
      expect(latestState.outbox, `expected preserved outbox ref on account mutation: ${label}`).toBe(
        prevOutboxRef,
      );

      // Reset back to baseline for next field mutation
      currentAccount = makeConnectedAccount();
      await act(async () => {
        await latestState.refresh();
      });
    }

    unmount();
  });

  it('resets state and cancels timers when user becomes ineligible (pupil, viewAs, mustChangePassword)', async () => {
    vi.useFakeTimers();
    vi.mocked(api.getWebUntisOutbox).mockImplementation(async () => structuredClone(makeRichOutbox()));
    vi.mocked(api.getWebUntisAccount).mockImplementation(async () =>
      structuredClone(makeConnectedAccount()),
    );

    const ineligibleUsers: User[] = [
      { ...teacherUser, id: 'u-pupil', role: 'pupil' },
      { ...teacherUser, viewAs: true },
      { ...teacherUser, mustChangePassword: true },
    ];

    for (const ineligible of ineligibleUsers) {
      vi.mocked(api.getWebUntisOutbox).mockClear();
      vi.mocked(api.getWebUntisAccount).mockClear();

      const { result, rerender, unmount } = renderHook(({ user }) => useWebUntisOutbox(user), {
        initialProps: { user: teacherUser as User | null },
      });

      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.outbox?.failedCount).toBe(1);
      expect(result.current.accountStatus?.connected).toBe(true);

      rerender({ user: ineligible });
      expect(result.current.outbox).toBeNull();
      expect(result.current.accountStatus).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(120_000);
        await Promise.resolve();
      });
      expect(api.getWebUntisOutbox).toHaveBeenCalledTimes(1);
      expect(api.getWebUntisAccount).toHaveBeenCalledTimes(1);

      unmount();
    }
  });
});
