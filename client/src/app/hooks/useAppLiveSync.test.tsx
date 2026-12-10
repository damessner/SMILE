import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAppLiveSync } from './useAppLiveSync';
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
        first.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: false,
          canRate: true,
        });
      });

      expect(loadClassData).not.toHaveBeenCalled();
      expect(refreshYellowCardAlerts).not.toHaveBeenCalled();

      act(() => first.simulateClose(1006));
      await act(async () => vi.advanceTimersByTimeAsync(250));

      const second = MockWebSocket.instances[1]!;
      expect(second).toBeDefined();
      act(() => second.onopen?.());
      act(() => {
        second.simulateMessage({
          type: 'SYNCED',
          classId: 101,
          isLockedByConference: false,
          canRate: true,
        });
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
});
