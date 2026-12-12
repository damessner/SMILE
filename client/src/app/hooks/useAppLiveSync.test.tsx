import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useAppLiveSync } from './useAppLiveSync';
import { ToastProvider } from '../../components/Toast';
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
});

describe('useAppLiveSync timeout return, no-show, and overdue alerts', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
  });

  const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>;

  it('shows live toasts for TIMEOUT_RESOLVED, TIMEOUT_NO_SHOW, and TIMEOUT_OVERDUE targeting the class or teacher', async () => {
    const teacherUser: User = { ...mockUser, teacherId: 42 };
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();
    const { unmount } = renderHook(
      () =>
        useAppLiveSync({
          selectedClassId: 101,
          currentUser: teacherUser,
          loadClassData,
          refreshYellowCardAlerts,
          setPupils,
        }),
      { wrapper },
    );

    try {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;

      act(() => {
        ws.simulateMessage({
          type: 'TIMEOUT_RESOLVED',
          incident: { id: 't-1', classId: 101, pupilId: 5 },
          pupilName: 'Lukas Berger',
          className: '3a',
          sentByTeacherId: 42,
          resolvedByShort: 'MUE',
        });
      });
      expect(
        screen.getByText(
          /Rückkehr aus der Lernwerkstatt: Lukas Berger \(Klasse 3a\) ist auf dem Rückweg in die Klasse/i,
        ),
      ).toBeInTheDocument();

      act(() => {
        ws.simulateMessage({
          type: 'TIMEOUT_NO_SHOW',
          incident: { id: 't-2', classId: 101, pupilId: 6 },
          pupilName: 'Mia Huber',
          className: '3a',
          sentByTeacherId: 42,
        });
      });
      expect(
        screen.getByText(
          /Nicht erschienen: Mia Huber \(Klasse 3a\) ist nicht in der Lernwerkstatt angekommen/i,
        ),
      ).toBeInTheDocument();

      act(() => {
        ws.simulateMessage({
          type: 'TIMEOUT_OVERDUE',
          incident: { id: 't-3', classId: 202, pupilId: 7 },
          pupilName: 'Tim Kurz',
          className: '4b',
          sentByTeacherId: 42,
        });
      });
      expect(
        screen.getByText(
          /Überfällig: Tim Kurz \(Klasse 4b\) ist noch nicht in der Lernwerkstatt angekommen/i,
        ),
      ).toBeInTheDocument();
    } finally {
      unmount();
    }
  });

  it('does not show a toast when the alert belongs to another class and another teacher', async () => {
    const teacherUser: User = { ...mockUser, teacherId: 42 };
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();
    const { unmount } = renderHook(
      () =>
        useAppLiveSync({
          selectedClassId: 101,
          currentUser: teacherUser,
          loadClassData,
          refreshYellowCardAlerts,
          setPupils,
        }),
      { wrapper },
    );

    try {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
      act(() => {
        ws.simulateMessage({
          type: 'TIMEOUT_NO_SHOW',
          incident: { id: 't-99', classId: 999, pupilId: 99 },
          pupilName: 'Fremdes Kind',
          className: '4c',
          sentByTeacherId: 88,
        });
      });
      expect(screen.queryByText(/Fremdes Kind/i)).toBeNull();
    } finally {
      unmount();
    }
  });
});
