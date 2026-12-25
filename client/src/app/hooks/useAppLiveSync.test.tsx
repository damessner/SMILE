import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useAppLiveSync } from './useAppLiveSync';
import { createRefreshCoordinator } from '../refreshCoordinator';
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

describe('useAppLiveSync timeout return, no-show, and overdue alerts', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastProvider>{children}</ToastProvider>
  );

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
        screen.getAllByText(
          /Rückkehr aus der Lernwerkstatt: Lukas Berger \(Klasse 3a\) ist auf dem Rückweg in die Klasse/i,
        ).length,
      ).toBeGreaterThanOrEqual(1);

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
        screen.getAllByText(
          /Nicht erschienen: Mia Huber \(Klasse 3a\) ist nicht in der Lernwerkstatt angekommen/i,
        ).length,
      ).toBeGreaterThanOrEqual(1);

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
        screen.getAllByText(
          /Überfällig: Tim Kurz \(Klasse 4b\) ist noch nicht in der Lernwerkstatt angekommen/i,
        ).length,
      ).toBeGreaterThanOrEqual(1);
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

  it('skips loadClassData for unrelated-class timeout frames even when top-level classId is omitted and dispatches typed detail', async () => {
    const teacherUser: User = { ...mockUser, teacherId: 42 };
    const loadClassData = vi.fn().mockResolvedValue(undefined);
    const refreshYellowCardAlerts = vi.fn().mockResolvedValue(undefined);
    const setPupils = vi.fn();
    const receivedDetails: unknown[] = [];
    const onTimeoutsUpdated = (event: Event) => {
      receivedDetails.push((event as CustomEvent).detail);
    };
    window.addEventListener('smile:timeouts-updated', onTimeoutsUpdated);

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
          type: 'TIMEOUT_ISSUED',
          incident: { id: 't-u1', classId: 202, pupilId: 10 },
          kind: 'timeout',
          isEscalationTriggered: false,
        });
        ws.simulateMessage({
          type: 'TIMEOUT_CHECKED_IN',
          incident: { id: 't-u2', classId: 202, pupilId: 11 },
        });
        ws.simulateMessage({
          type: 'TIMEOUT_RESOLVED',
          incident: { id: 't-u3', class_id: 202, pupilId: 12 },
        });
        ws.simulateMessage({
          type: 'TIMEOUT_NO_SHOW',
          incident: { id: 't-u4', classId: 202, pupilId: 13 },
        });
        ws.simulateMessage({
          type: 'TIMEOUT_OVERDUE',
          incident: { id: 't-u5', class_id: 202, pupilId: 14 },
        });
      });

      expect(loadClassData).not.toHaveBeenCalled();
      expect(receivedDetails).toEqual([
        {
          eventType: 'TIMEOUT_ISSUED',
          classId: 202,
          kind: 'timeout',
          isEscalationTriggered: false,
        },
        {
          eventType: 'TIMEOUT_CHECKED_IN',
          classId: 202,
          kind: undefined,
          isEscalationTriggered: undefined,
        },
        {
          eventType: 'TIMEOUT_RESOLVED',
          classId: 202,
          kind: undefined,
          isEscalationTriggered: undefined,
        },
        {
          eventType: 'TIMEOUT_NO_SHOW',
          classId: 202,
          kind: undefined,
          isEscalationTriggered: undefined,
        },
        {
          eventType: 'TIMEOUT_OVERDUE',
          classId: 202,
          kind: undefined,
          isEscalationTriggered: undefined,
        },
      ]);
    } finally {
      window.removeEventListener('smile:timeouts-updated', onTimeoutsUpdated);
      unmount();
    }
  });

  it('calls loadClassData(101, { rerunIfInFlight: true }) and shows toasts for matching-class timeout frames', async () => {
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
          classId: 101,
          incident: { id: 't-m1', classId: 101, pupilId: 5 },
          pupilName: 'Jonas Frei',
          className: '3a',
          sentByTeacherId: 88,
        });
        ws.simulateMessage({
          type: 'TIMEOUT_NO_SHOW',
          classId: 101,
          incident: { id: 't-m2', classId: 101, pupilId: 6 },
          pupilName: 'Eva Lang',
          className: '3a',
          sentByTeacherId: 88,
        });
        ws.simulateMessage({
          type: 'TIMEOUT_OVERDUE',
          classId: 101,
          incident: { id: 't-m3', classId: 101, pupilId: 7 },
          pupilName: 'Paul Stark',
          className: '3a',
          sentByTeacherId: 88,
        });
      });

      expect(loadClassData).toHaveBeenCalledTimes(3);
      expect(loadClassData).toHaveBeenCalledWith(101, { rerunIfInFlight: true });
      expect(
        screen.getAllByText(/Rückkehr aus der Lernwerkstatt: Jonas Frei/i).length,
      ).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Nicht erschienen: Eva Lang/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Überfällig: Paul Stark/i).length).toBeGreaterThanOrEqual(1);
    } finally {
      unmount();
    }
  });
});
