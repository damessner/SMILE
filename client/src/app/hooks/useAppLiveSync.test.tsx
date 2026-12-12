import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAppLiveSync } from './useAppLiveSync';
import { createRefreshCoordinator } from '../refreshCoordinator';
import type { User } from '../../types';

class MockWebSocket {
  static OPEN = 1;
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
    setTimeout(() => {
      this.onopen?.();
    }, 0);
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

describe('useAppLiveSync reconnect reload', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
  });

  it('reloads active class data and yellow-card alerts on reconnect SYNCED but not on initial SYNCED', async () => {
    vi.useFakeTimers();
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();

    const { unmount } = renderHook(() =>
      useAppLiveSync({
        selectedClassId: 101,
        currentUser: mockUser,
        loadClassData,
        refreshYellowCardAlerts,
        setPupils,
      }),
    );

    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));

      const first = MockWebSocket.instances[0]!;
      act(() => {
        first.simulateMessage({ type: 'SYNCED', classId: 101, isLockedByConference: false, canRate: true });
      });

      expect(loadClassData).not.toHaveBeenCalled();
      expect(refreshYellowCardAlerts).not.toHaveBeenCalled();

      act(() => first.simulateClose(1006));
      await act(async () => vi.advanceTimersByTimeAsync(250));

      const second = MockWebSocket.instances[1]!;
      expect(second).toBeDefined();
      act(() => second.onopen?.());
      act(() => {
        second.simulateMessage({ type: 'SYNCED', classId: 101, isLockedByConference: false, canRate: true });
      });

      expect(loadClassData).toHaveBeenCalledTimes(1);
      expect(loadClassData).toHaveBeenCalledWith(101, { rerunIfInFlight: true });
      expect(refreshYellowCardAlerts).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('skips refreshYellowCardAlerts for green and red card local echoes and remote events, but refreshes for yellow and unknown-type revokes', async () => {
    vi.useFakeTimers();
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();
    const coordinator = createRefreshCoordinator();

    const { unmount } = renderHook(() =>
      useAppLiveSync({
        selectedClassId: 101,
        currentUser: mockUser,
        loadClassData,
        refreshYellowCardAlerts,
        setPupils,
        coordinator,
        isBehaviorViewActive: true,
      }),
    );

    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const ws = MockWebSocket.instances[0]!;

      // Local echo for green card -> skips refreshYellowCardAlerts
      const greenLocal = coordinator.beginLocalMutation(['CARD_ISSUED'], {
        entityId: 'g-local',
        classId: 101,
      });
      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'g-local', classId: 101, cardType: 'green' },
        });
      });
      greenLocal.finish();
      expect(refreshYellowCardAlerts).not.toHaveBeenCalled();
      expect(loadClassData).not.toHaveBeenCalled();

      // Local echo for red card -> skips refreshYellowCardAlerts
      const redLocal = coordinator.beginLocalMutation(['CARD_ISSUED'], {
        entityId: 'r-local',
        classId: 101,
      });
      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'r-local', classId: 101, cardType: 'red' },
        });
      });
      redLocal.finish();
      expect(refreshYellowCardAlerts).not.toHaveBeenCalled();

      // Local echo for yellow card -> refreshes alerts
      const yellowLocal = coordinator.beginLocalMutation(['CARD_ISSUED'], {
        entityId: 'y-local',
        classId: 101,
      });
      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'y-local', classId: 101, cardType: 'yellow' },
        });
      });
      yellowLocal.finish();
      await act(async () => {
        await Promise.resolve();
      });
      expect(refreshYellowCardAlerts).toHaveBeenCalledTimes(1);

      // Remote green and red cards -> do not refresh alerts
      act(() => {
        ws.simulateMessage({
          type: 'CARDS_BULK_ISSUED',
          classId: 101,
          cardType: 'green',
          cards: [],
        });
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'r-remote', classId: 101, cardType: 'red' },
        });
      });
      expect(refreshYellowCardAlerts).toHaveBeenCalledTimes(1);

      // Remote CARD_REVOKED without cardType -> conservatively refreshes alerts
      act(() => {
        ws.simulateMessage({
          type: 'CARD_REVOKED',
          cardId: 'c-revoked',
          pupilId: 7,
        });
      });
      expect(refreshYellowCardAlerts).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('skips loadClassData on remote green card events only when behavior view is active and always dispatches smile:cards-updated', async () => {
    vi.useFakeTimers();
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();
    const cardsUpdatedSpy = vi.fn();
    window.addEventListener('smile:cards-updated', cardsUpdatedSpy);

    const { rerender, unmount } = renderHook(
      ({ isBehaviorViewActive }: { isBehaviorViewActive: boolean }) =>
        useAppLiveSync({
          selectedClassId: 101,
          currentUser: mockUser,
          loadClassData,
          refreshYellowCardAlerts,
          setPupils,
          isBehaviorViewActive,
        }),
      { initialProps: { isBehaviorViewActive: true } },
    );

    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const ws = MockWebSocket.instances[0]!;

      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'g-1', classId: 101, cardType: 'green' },
        });
        ws.simulateMessage({
          type: 'CARDS_BULK_ISSUED',
          classId: 101,
          cardType: 'green',
          cards: [],
        });
        ws.simulateMessage({
          type: 'CARD_NOTE_UPDATED',
          card: { id: 'g-1', classId: 101, cardType: 'green', note: 'Updated' },
        });
      });

      expect(loadClassData).not.toHaveBeenCalled();
      expect(refreshYellowCardAlerts).not.toHaveBeenCalled();
      expect(cardsUpdatedSpy).toHaveBeenCalledTimes(3);

      // Remote yellow card still calls loadClassData even when behavior view is active
      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'y-1', classId: 101, cardType: 'yellow' },
        });
      });
      expect(loadClassData).toHaveBeenCalledTimes(1);
      expect(refreshYellowCardAlerts).toHaveBeenCalledTimes(1);

      // When behavior view is NOT active (e.g. Bewertung tab), green card still reloads class data
      rerender({ isBehaviorViewActive: false });
      act(() => {
        ws.simulateMessage({
          type: 'CARD_ISSUED',
          card: { id: 'g-2', classId: 101, cardType: 'green' },
        });
      });
      expect(loadClassData).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener('smile:cards-updated', cardsUpdatedSpy);
      unmount();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
