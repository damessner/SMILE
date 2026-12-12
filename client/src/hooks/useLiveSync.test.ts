import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLiveSync } from './useLiveSync';
import type { User } from '../types';
import { batchUpdateItems } from '../services/api';

vi.mock('../services/api', () => ({
  batchUpdateItems: vi.fn(),
  SESSION_EXPIRED_EVENT: 'smile-session-expired',
}));

class MockWebSocket {
  static OPEN = 1;
  static autoOpen = true;
  static instances: MockWebSocket[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onclose: ((ev: any) => void) | null = null;
  onmessage: ((ev: any) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  readyState = 1;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
    if (MockWebSocket.autoOpen) {
      setTimeout(() => {
        this.onopen?.();
      }, 0);
    }
  }

  send = vi.fn();
  close = vi.fn(() => {
    this.onclose?.({ code: 1000 });
  });

  simulateMessage(data: any) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  simulateClose(code: number, reason = 'network failure') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

(window as any).WebSocket = MockWebSocket;

const mockUser: User = {
  id: 'u-1',
  username: 'teacher1',
  role: 'teacher',
  mustChangePassword: false,
};

describe('useLiveSync event handling symmetry', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    MockWebSocket.autoOpen = true;
  });

  it('dispatches onRatingUpdated for all server broadcast event types including TIMEOUT_ISSUED and FINAL_RANK_CONFIRMED', async () => {
    const onRatingUpdated = vi.fn();

    renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(ws).toBeDefined();

    const SERVER_EMITTED_EVENTS = [
      'CARD_ISSUED',
      'CARDS_BULK_ISSUED',
      'CARD_REVOKED',
      'CARDS_BULK_REVOKED',
      'CARD_NOTE_UPDATED',
      'BATCH_ITEMS_UPDATED',
      'BATCH_DEFAULTS_APPLIED',
      'PUPIL_RANKING_SUBMITTED',
      'PUPIL_RANKING_REOPENED',
      'STATUS_UPDATED',
      'TIMEOUT_ISSUED',
      'TIMEOUT_CHECKED_IN',
      'TIMEOUT_RESOLVED',
      'TIMEOUT_NO_SHOW',
      'TIMEOUT_OVERDUE',
      'TIMEOUT_DELETED',
      'TIMEOUT_ESCALATION_UPDATED',
      'FINAL_RANK_CONFIRMED',
      'FINAL_RANK_REVOKED',
      'PUPIL_ROSTER_CHANGED',
    ];

    for (const eventType of SERVER_EMITTED_EVENTS) {
      act(() => {
        ws.simulateMessage({ type: eventType, pupilId: 1, classId: 101 });
      });
      expect(onRatingUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ type: eventType, pupilId: 1 }),
      );
    }
  });

  it('logs a warning for unknown live sync events', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderHook(() => useLiveSync(101, mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(ws).toBeDefined();

    act(() => {
      ws.simulateMessage({ type: 'UNKNOWN_CUSTOM_EVENT', foo: 'bar' });
    });

    expect(warnSpy).toHaveBeenCalledWith('Unknown live sync message type:', 'UNKNOWN_CUSTOM_EVENT');
    warnSpy.mockRestore();
  });

  it('does not dispatch retired server event aliases', async () => {
    const onRatingUpdated = vi.fn();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(ws).toBeDefined();
    for (const type of ['TIMEOUT_CREATED', 'FINAL_RANK_LOCKED']) {
      act(() => ws.simulateMessage({ type }));
      expect(onRatingUpdated).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith('Unknown live sync message type:', type);
    }
    warnSpy.mockRestore();
  });

  it('exposes the authoritative canRate permission from SYNCED', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    act(() => ws.simulateMessage({ type: 'SYNCED', classId: 101, canRate: false }));

    expect(result.current.canRate).toBe(false);
  });

  it('surfaces uncorrelated WebSocket errors instead of only logging them', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances.at(-1)!;
    act(() =>
      ws.simulateMessage({ type: 'ERROR', message: 'Klasse konnte nicht geöffnet werden.' }),
    );

    expect(result.current.connectionError).toBe('Klasse konnte nicht geöffnet werden.');
  });

  it('drops canRate and forwards CLASS_ACCESS_REVOKED so the app can reload the class', async () => {
    // The server evicts the socket from the room when access is revoked. The
    // client used to ignore the code entirely, leaving a writable-looking
    // grid on a stale roster until a write failed with a misleading error.
    const onRatingUpdated = vi.fn();
    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances.at(-1)!;
    act(() => ws.simulateMessage({ type: 'SYNCED', classId: 101, canRate: true }));
    expect(result.current.canRate).toBe(true);

    act(() =>
      ws.simulateMessage({
        type: 'ERROR',
        code: 'CLASS_ACCESS_REVOKED',
        classId: 101,
        message: 'Ihr Zugriff auf diese Klasse wurde beendet.',
      }),
    );

    expect(result.current.canRate).toBe(false);
    expect(onRatingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ERROR', code: 'CLASS_ACCESS_REVOKED', classId: 101 }),
    );
  });

  it('sends the subject with a focus message so matching-item locks do not cross subjects', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    act(() => {
      (result.current.sendFocus as (...args: any[]) => void)(1, 'org_1', 'M');
    });

    const message = JSON.parse(String(ws.send.mock.calls.at(-1)?.[0]));
    expect(message).toMatchObject({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 1, itemKey: 'org_1', subjectCode: 'M' },
    });
  });

  it('keeps D and M locks distinct and only clears the unlocked subject', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      ws.simulateMessage({
        type: 'CELL_LOCKED',
        classId: 101,
        subjectCode: 'D',
        pupilId: 1,
        itemKey: 'org_1',
        teacherName: 'D-Lehrkraft',
      });
      ws.simulateMessage({
        type: 'CELL_LOCKED',
        classId: 101,
        subjectCode: 'M',
        pupilId: 1,
        itemKey: 'org_1',
        teacherName: 'M-Lehrkraft',
      });
    });
    expect(result.current.softLocks.size).toBe(2);

    act(() => {
      ws.simulateMessage({
        type: 'CELL_UNLOCKED',
        classId: 101,
        subjectCode: 'D',
        pupilId: 1,
        itemKey: 'org_1',
      });
    });
    expect([...result.current.softLocks.keys()]).toEqual(['M|1|org_1']);
  });

  it('reconnects with a bounded delay and re-subscribes to the selected class', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));

      const first = MockWebSocket.instances[0];
      expect(first.send).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'SUBSCRIBE_CLASS',
          payload: { classId: 101 },
        }),
      );
      act(() => first.simulateClose(1006));
      expect(result.current.isConnected).toBe(false);

      await act(async () => vi.advanceTimersByTimeAsync(249));
      expect(MockWebSocket.instances).toHaveLength(1);
      await act(async () => vi.advanceTimersByTimeAsync(1));

      expect(MockWebSocket.instances).toHaveLength(2);
      act(() => MockWebSocket.instances[1].onopen?.());
      expect(MockWebSocket.instances[1].send).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'SUBSCRIBE_CLASS',
          payload: { classId: 101 },
        }),
      );
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('does not retry a policy close and dispatches session recovery', async () => {
    vi.useFakeTimers();
    const sessionExpired = vi.fn();
    window.addEventListener('smile-session-expired', sessionExpired);
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const socket = MockWebSocket.instances[0];
      act(() => socket.simulateClose(1008, 'unauthenticated'));

      expect(result.current.connectionError).toBe('unauthenticated');
      expect(sessionExpired).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(MockWebSocket.instances).toHaveLength(1);
    } finally {
      unmount();
      window.removeEventListener('smile-session-expired', sessionExpired);
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('does not log the teacher out for a class-level policy close', async () => {
    vi.useFakeTimers();
    const sessionExpired = vi.fn();
    window.addEventListener('smile-session-expired', sessionExpired);
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      act(() => MockWebSocket.instances[0].simulateClose(1008, 'not authorised'));

      expect(result.current.connectionError).toBe('not authorised');
      expect(sessionExpired).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(MockWebSocket.instances).toHaveLength(1);
    } finally {
      unmount();
      window.removeEventListener('smile-session-expired', sessionExpired);
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('keeps probing slowly after the fast ladder is exhausted, without a permanent give-up', async () => {
    vi.useFakeTimers();
    MockWebSocket.autoOpen = false;
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    const delays = [250, 500, 1_000, 2_000, 4_000];
    try {
      for (const [attempt, delay] of delays.entries()) {
        const socket = MockWebSocket.instances.at(-1)!;
        act(() => socket.onopen?.());
        act(() => socket.simulateClose(1006));
        await act(async () => vi.advanceTimersByTimeAsync(delay));
        expect(MockWebSocket.instances).toHaveLength(attempt + 2);
      }

      const last = MockWebSocket.instances.at(-1)!;
      act(() => last.onopen?.());
      act(() => last.simulateClose(1006));
      await act(async () => vi.advanceTimersByTimeAsync(10_000));

      // The fast ladder is done: the long message is shown, but no give-up.
      expect(MockWebSocket.instances).toHaveLength(6);
      expect(result.current.connectionError).toBe(
        'Live-Verbindung konnte nicht wiederhergestellt werden.',
      );

      // A slow probe still opens a new socket instead of giving up forever.
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(MockWebSocket.instances).toHaveLength(7);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
      MockWebSocket.autoOpen = true;
    }
  });

  it('waits for a matching server acknowledgement before resolving a rating write', async () => {
    const onRatingUpdated = vi.fn();
    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    let write: Promise<void> | undefined;
    act(() => {
      write = result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D');
    });

    const message = JSON.parse(String(ws.send.mock.calls.at(-1)?.[0]));
    const requestId = message.payload.clientMutationId;
    expect(requestId).toEqual(expect.any(String));
    let settled = false;
    void write!.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    await act(async () => {
      ws.simulateMessage({
        type: 'RATING_ACK',
        clientMutationId: requestId,
      });
      await write;
    });
    await expect(write).resolves.toBeUndefined();
  });

  it('rejects a rating write when the server returns a correlated ERROR', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    let write: Promise<void> | undefined;
    act(() => {
      write = result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D');
    });
    const message = JSON.parse(String(ws.send.mock.calls.at(-1)?.[0]));
    const rejection = expect(write).rejects.toThrow('Die Abgabefrist ist abgelaufen.');

    await act(async () => {
      ws.simulateMessage({
        type: 'ERROR',
        clientMutationId: message.payload.clientMutationId,
        message: 'Die Abgabefrist ist abgelaufen.',
      });
    });

    await rejection;
  });

  it('rejects a rating write with CLASS_CONFERENCE_LOCKED when the class conference is locked', async () => {
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    let write: Promise<void> | undefined;
    act(() => {
      write = result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D');
    });
    const message = JSON.parse(String(ws.send.mock.calls.at(-1)?.[0]));
    const rejection = expect(write).rejects.toThrow(
      'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
    );

    await act(async () => {
      ws.simulateMessage({
        type: 'ERROR',
        clientMutationId: message.payload.clientMutationId,
        message:
          'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
        code: 'CLASS_CONFERENCE_LOCKED',
      });
    });

    await rejection;
  });

  it('applies the latest rating and version from a server conflict to the local evaluation', async () => {
    const onRatingUpdated = vi.fn();
    renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      ws.simulateMessage({
        type: 'CONFLICT',
        evaluationId: 'eval-math-1',
        pupilId: 7,
        itemKey: 'org_1',
        subjectCode: 'M',
        currentRating: 'sad',
        currentVersion: 9,
        updatedBy: 'Kollegin',
        message: 'Konflikt',
      });
    });

    expect(onRatingUpdated).toHaveBeenCalledWith({
      type: 'RATING_UPDATED',
      evaluationId: 'eval-math-1',
      pupilId: 7,
      itemKey: 'org_1',
      rating: 'sad',
      version: 9,
      updatedBy: 'Kollegin',
      updatedAt: undefined,
      subjectCode: 'M',
    });
  });

  it('reloads the class when a conflict carries no evaluation to reconcile', async () => {
    const onRatingUpdated = vi.fn();
    renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      // The server lost the race and found no evaluation row left to patch: patching a
      // single cell here would leave every other stale value on screen.
      ws.simulateMessage({
        type: 'CONFLICT',
        classId: 101,
        pupilId: 7,
        itemKey: 'org_1',
        subjectCode: 'M',
        currentRating: '',
        currentVersion: 0,
        updatedBy: '',
        message: 'Konflikt',
      });
    });

    expect(onRatingUpdated).toHaveBeenCalledWith({
      type: 'BATCH_ITEMS_UPDATED',
      classId: 101,
      pupilId: 7,
      subjectCode: 'M',
    });
  });

  it('reloads the class when a conflict reports an evaluation but no current version', async () => {
    const onRatingUpdated = vi.fn();
    renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      ws.simulateMessage({
        type: 'CONFLICT',
        evaluationId: 'eval-math-1',
        classId: 101,
        pupilId: 7,
        itemKey: 'org_1',
        subjectCode: 'M',
        message: 'Konflikt',
      });
    });

    expect(onRatingUpdated).toHaveBeenCalledWith({
      type: 'BATCH_ITEMS_UPDATED',
      classId: 101,
      pupilId: 7,
      subjectCode: 'M',
    });
    expect(onRatingUpdated).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'RATING_UPDATED' }),
    );
  });

  it('reloads the class when an HTTP conflict has no evaluation id to patch', async () => {
    const onRatingUpdated = vi.fn();
    vi.mocked(batchUpdateItems).mockRejectedValueOnce(
      Object.assign(new Error('Konflikt'), {
        code: 'CONFLICT',
        details: {
          classId: 101,
          pupilId: 1,
          itemKey: 'org_1',
          subjectCode: 'M',
        },
      }),
    );
    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    MockWebSocket.instances.at(-1)!.readyState = 3;

    await expect(
      result.current.sendRating(1, 'criterion-1', 'smile', 'org_1', 4, 'M') as any,
    ).rejects.toThrow('Konflikt');
    expect(onRatingUpdated).toHaveBeenCalledWith({
      type: 'BATCH_ITEMS_UPDATED',
      classId: 101,
      pupilId: 1,
      subjectCode: 'M',
    });
  });

  it('rejects a failed HTTP fallback instead of logging and resolving it as saved', async () => {
    vi.mocked(batchUpdateItems).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useLiveSync(101, mockUser));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    ws.readyState = 3;

    await expect(
      result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D'),
    ).rejects.toThrow('offline');
  });

  it('applies the confirmed item version after a successful HTTP fallback', async () => {
    const onRatingUpdated = vi.fn();
    const updatedAt = '2026-10-07T14:00:00.000Z';
    vi.mocked(batchUpdateItems).mockResolvedValueOnce({
      items: [
        {
          id: 'item-1',
          evaluationId: 'eval-math-1',
          itemKey: 'org_1',
          rating: 'smile',
          version: 4,
          updatedAt,
        },
      ],
    });
    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    MockWebSocket.instances.at(-1)!.readyState = 3;

    await act(async () => {
      await result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 3, 'M');
    });

    expect(onRatingUpdated).toHaveBeenCalledWith({
      type: 'RATING_UPDATED',
      evaluationId: 'eval-math-1',
      pupilId: 1,
      classId: 101,
      itemId: 'item-1',
      itemKey: 'org_1',
      rating: 'smile',
      version: 4,
      updatedAt,
      subjectCode: 'M',
    });
  });

  it('reconciles the displayed item after an HTTP fallback concurrency conflict', async () => {
    const onRatingUpdated = vi.fn();
    vi.mocked(batchUpdateItems).mockRejectedValueOnce(
      Object.assign(new Error('Konflikt'), {
        code: 'CONFLICT',
        details: {
          evaluationId: 'eval-1',
          pupilId: 1,
          itemKey: 'org_1',
          subjectCode: 'M',
          currentRating: 'sad',
          currentVersion: 9,
          updatedBy: 'Kollegin',
        },
      }),
    );
    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    MockWebSocket.instances.at(-1)!.readyState = 3;

    await expect(
      result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 7, 'M'),
    ).rejects.toThrow('Konflikt');
    expect(batchUpdateItems).toHaveBeenCalledWith(1, 101, 'M', [
      { criterionId: 'criterion-1', itemKey: 'org_1', rating: 'smile', version: 7 },
    ]);
    expect(onRatingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'RATING_UPDATED',
        evaluationId: 'eval-1',
        subjectCode: 'M',
        rating: 'sad',
        version: 9,
      }),
    );
  });

  it('subscribes to multiple classes when classId is an array, e.g. [101, 999]', async () => {
    const onRatingUpdated = vi.fn();
    renderHook(() => useLiveSync([101, 999], mockUser, onRatingUpdated));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    expect(ws).toBeDefined();

    const sent = ws.send.mock.calls.map(([m]) => JSON.parse(m as string));
    expect(sent).toEqual([
      { type: 'SUBSCRIBE_CLASS', payload: { classId: 101 } },
      { type: 'SUBSCRIBE_CLASS', payload: { classId: 999 } },
    ]);

    // Dispatches TIMEOUT_ISSUED and TIMEOUT_RESOLVED
    act(() => {
      ws.simulateMessage({
        type: 'TIMEOUT_ISSUED',
        incident: { id: 'inc-1', pupilId: 1, classId: 101 },
      });
    });
    expect(onRatingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TIMEOUT_ISSUED' }),
    );

    act(() => {
      ws.simulateMessage({
        type: 'TIMEOUT_RESOLVED',
        incident: { id: 'inc-1', pupilId: 1, classId: 101 },
      });
    });
    expect(onRatingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TIMEOUT_RESOLVED' }),
    );
  });

  it('manages classRoundLocks per subscribed class independently', async () => {
    const { result } = renderHook(() => useLiveSync([101, 102], mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(ws).toBeDefined();

    // Initial SYNCED for class 101: locked
    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 101,
        roundId: 'round-1',
        isLockedByConference: true,
        canRate: true,
      });
    });

    expect(result.current.classRoundLocks.get(101)).toBe(true);
    expect(result.current.classRoundLocks.get(102)).toBeUndefined();
    expect(result.current.isLockedByConference).toBe(true);

    // SYNCED for class 102: unlocked
    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 102,
        roundId: 'round-1',
        isLockedByConference: false,
        canRate: true,
      });
    });

    expect(result.current.classRoundLocks.get(101)).toBe(true);
    expect(result.current.classRoundLocks.get(102)).toBe(false);

    // Lock class 102 via broadcast: only class 102 changes
    act(() => {
      ws.simulateMessage({
        type: 'VOTING_LOCK_CHANGED',
        classId: 102,
        roundId: 'round-1',
        isLocked: true,
      });
    });

    expect(result.current.classRoundLocks.get(101)).toBe(true);
    expect(result.current.classRoundLocks.get(102)).toBe(true);

    // Unlock class 101 via broadcast: only class 101 changes
    act(() => {
      ws.simulateMessage({
        type: 'VOTING_LOCK_CHANGED',
        classId: 101,
        roundId: 'round-1',
        isLocked: false,
      });
    });

    expect(result.current.classRoundLocks.get(101)).toBe(false);
    expect(result.current.classRoundLocks.get(102)).toBe(true);
    expect(result.current.isLockedByConference).toBe(false);
  });
});

describe('useLiveSync per-class write permission', () => {
  it('derives canRate from the primary subscribed class, not the last SYNCED received', async () => {
    // A teacher with an LW duty room subscribes to [selected class, 999]. A room
    // they may read but not rate in must not turn the grid read-only.
    const { result } = renderHook(() => useLiveSync([101, 999], mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 101,
        roundId: 'round-1',
        isLockedByConference: false,
        canRate: true,
      });
    });
    expect(result.current.canRate).toBe(true);

    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 999,
        roundId: 'round-1',
        isLockedByConference: false,
        canRate: false,
      });
    });

    // 999 was seen last, but the selected class 101 stays writable.
    expect(result.current.canRate).toBe(true);
  });

  it('applies a lock broadcast as a lock, and a SYNCED as the caller permission', async () => {
    const { result } = renderHook(() => useLiveSync([101], mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];

    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 101,
        roundId: 'round-1',
        isLockedByConference: true,
        canRate: true,
      });
    });
    // The entry the grid reads holds only the lock verdict and the permission.
    expect(result.current.classSyncState.get(101)).toEqual({ isLocked: true, canRate: true });

    act(() => {
      ws.simulateMessage({
        type: 'VOTING_LOCK_CHANGED',
        classId: 101,
        roundId: 'round-1',
        isLocked: false,
      });
    });

    // A lock broadcast carries no permission, so the previous canRate survives.
    expect(result.current.classSyncState.get(101)).toEqual({ isLocked: false, canRate: true });
    expect(result.current.classRoundLocks.get(101)).toBe(false);
    expect(result.current.isLockedByConference).toBe(false);
  });

  it('lets the class roster seed the lock state before the first SYNCED arrives', async () => {
    const { result } = renderHook(() => useLiveSync([202], mockUser));

    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    act(() => {
      result.current.setClassSyncState(202, { isLocked: true });
    });

    // The roster already reported the class locked, so the grid must not open a
    // write window before the socket confirms it.
    expect(result.current.classRoundLocks.get(202)).toBe(true);
    expect(result.current.isLockedByConference).toBe(true);

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    act(() => {
      ws.simulateMessage({
        type: 'SYNCED',
        classId: 202,
        roundId: 'round-7',
        isLockedByConference: true,
        canRate: false,
      });
    });
    expect(result.current.canRate).toBe(false);
  });

  it('invokes onReconnected once on reconnect SYNCED and never on initial SYNCED', async () => {
    vi.useFakeTimers();
    const onReconnected = vi.fn();
    const startIdx = MockWebSocket.instances.length;
    const { unmount } = renderHook(() =>
      useLiveSync([101, 999], mockUser, undefined, onReconnected),
    );
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));

      const first = MockWebSocket.instances[startIdx]!;
      act(() => {
        first.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: false,
          canRate: true,
        });
        first.simulateMessage({
          type: 'SYNCED',
          classId: 999,
          isLockedByConference: false,
          canRate: false,
        });
      });
      expect(onReconnected).not.toHaveBeenCalled();

      // Disconnect and wait for reconnect
      act(() => first.simulateClose(1006));
      await act(async () => vi.advanceTimersByTimeAsync(250));

      const second = MockWebSocket.instances[startIdx + 1]!;
      expect(second).toBeDefined();
      act(() => second.onopen?.());
      act(() => {
        second.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: false,
          canRate: true,
        });
        second.simulateMessage({
          type: 'SYNCED',
          classId: 999,
          isLockedByConference: false,
          canRate: false,
        });
      });
      expect(onReconnected).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('sets conflict state on HTTP fallback CONFLICT so ConflictBanner is rendered', async () => {
    const onRatingUpdated = vi.fn();
    vi.mocked(batchUpdateItems).mockRejectedValueOnce(
      Object.assign(new Error('Bewertung wurde zwischenzeitlich geändert.'), {
        code: 'CONFLICT',
        details: {
          evaluationId: 'eval-1',
          pupilId: 1,
          itemKey: 'org_1',
          subjectCode: 'M',
          currentRating: 'sad',
          currentVersion: 9,
          updatedBy: 'Kollegin',
        },
      }),
    );

    const { result } = renderHook(() => useLiveSync(101, mockUser, onRatingUpdated));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    MockWebSocket.instances.at(-1)!.readyState = 3;

    await act(async () => {
      await expect(
        result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 7, 'M'),
      ).rejects.toThrow('Bewertung wurde zwischenzeitlich geändert.');
    });

    expect(result.current.conflict).toEqual({
      pupilId: 1,
      itemKey: 'org_1',
      subjectCode: 'M',
      currentRating: 'sad',
      currentVersion: 9,
      updatedBy: 'Kollegin',
      message: 'Bewertung wurde zwischenzeitlich geändert.',
    });
  });
});

describe('useLiveSync manual reconnect and transient buffering', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    MockWebSocket.autoOpen = true;
  });

  it('manual reconnect() resets the reconnect timer and opens a new socket immediately', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const first = MockWebSocket.instances[0]!;
      act(() => first.simulateClose(1006));
      expect(MockWebSocket.instances).toHaveLength(1);

      // Reconnect timer is pending (250ms); manual reconnect fires immediately without waiting.
      act(() => result.current.reconnect());
      expect(MockWebSocket.instances).toHaveLength(2);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('buffers in-flight rating writes across a transient disconnect and replays them on SYNCED', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const first = MockWebSocket.instances[0]!;

      let write: Promise<void> | undefined;
      act(() => {
        write = result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D');
      });
      const initialMsg = JSON.parse(String(first.send.mock.calls.at(-1)?.[0]));
      const mutationId = initialMsg.payload.clientMutationId;

      // Transient disconnect before RATING_ACK arrives must NOT reject immediately.
      let settled = false;
      void write!.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      act(() => first.simulateClose(1006));
      await Promise.resolve();
      expect(settled).toBe(false);

      // Reconnect and receive SYNCED (unlocked) -> replays UPDATE_RATING with same clientMutationId.
      await act(async () => vi.advanceTimersByTimeAsync(250));
      const second = MockWebSocket.instances[1]!;
      await act(async () => vi.advanceTimersByTimeAsync(0));
      act(() => {
        second.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: false,
          canRate: true,
        });
      });

      const replayedCalls = second.send.mock.calls.map(([m]) => JSON.parse(String(m)));
      expect(replayedCalls).toContainEqual(
        expect.objectContaining({
          type: 'UPDATE_RATING',
          payload: expect.objectContaining({
            classId: 101,
            pupilId: 1,
            itemKey: 'org_1',
            rating: 'smile',
            clientMutationId: mutationId,
          }),
        }),
      );

      await act(async () => {
        second.simulateMessage({ type: 'RATING_ACK', clientMutationId: mutationId });
        await write;
      });
      await expect(write).resolves.toBeUndefined();
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('rejects buffered rating writes when SYNCED reports isLockedByConference=true after reconnect', async () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useLiveSync(101, mockUser));
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const first = MockWebSocket.instances[0]!;

      let write: Promise<void> | undefined;
      act(() => {
        write = result.current.sendRating(1, 'criterion-1', 'org_1', 'smile', 1, 'D');
      });
      const rejection = expect(write).rejects.toMatchObject({ code: 'CLASS_CONFERENCE_LOCKED' });

      act(() => first.simulateClose(1006));
      await act(async () => vi.advanceTimersByTimeAsync(250));
      const second = MockWebSocket.instances[1]!;
      await act(async () => vi.advanceTimersByTimeAsync(0));

      act(() => {
        second.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: true,
          canRate: false,
        });
      });

      await rejection;
      const sentTypes = second.send.mock.calls.map(([m]) => JSON.parse(String(m)).type);
      expect(sentTypes).not.toContain('UPDATE_RATING');
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
