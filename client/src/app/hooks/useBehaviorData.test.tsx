import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { TimeoutsUpdatedEventDetail } from './useAppLiveSync';
import { useBehaviorData } from './useBehaviorData';

vi.mock('../../services/api', () => ({
  getActiveTimeouts: vi.fn(),
  getClassCards: vi.fn(),
  getClassTimeouts: vi.fn(),
  getTimeoutHistory: vi.fn(),
}));

describe('useBehaviorData smile:timeouts-updated scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getActiveTimeouts).mockResolvedValue([]);
    vi.mocked(api.getClassCards).mockResolvedValue([]);
    vi.mocked(api.getClassTimeouts).mockResolvedValue([]);
    vi.mocked(api.getTimeoutHistory).mockResolvedValue([]);
  });

  it('refreshes only loadTimeoutsData for an unrelated-class timeout event', async () => {
    const { unmount } = renderHook(() =>
      useBehaviorData({
        enabled: true,
        selectedClassId: 101,
        isLiveConnected: true,
        isLwView: false,
      }),
    );

    try {
      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassCards).toHaveBeenCalledTimes(1);
      });

      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getClassCards).mockClear();

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: {
              eventType: 'TIMEOUT_ISSUED',
              classId: 202,
              kind: 'timeout',
              isEscalationTriggered: false,
            },
          }),
        );
      });

      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
      });
      expect(api.getClassTimeouts).not.toHaveBeenCalled();
      expect(api.getClassCards).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('runs getClassTimeouts and skips getClassCards on matching-class TIMEOUT_RESOLVED, and runs both on TIMEOUT_ISSUED', async () => {
    const { unmount } = renderHook(() =>
      useBehaviorData({
        enabled: true,
        selectedClassId: 101,
        isLiveConnected: true,
        isLwView: false,
      }),
    );

    try {
      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassCards).toHaveBeenCalledTimes(1);
      });

      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getClassCards).mockClear();

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: {
              eventType: 'TIMEOUT_RESOLVED',
              classId: 101,
            },
          }),
        );
      });

      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
      });
      expect(api.getClassCards).not.toHaveBeenCalled();

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: {
              eventType: 'TIMEOUT_ISSUED',
              classId: 101,
              kind: 'timeout',
              isEscalationTriggered: false,
            },
          }),
        );
      });

      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(2);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(2);
        expect(api.getClassCards).toHaveBeenCalledTimes(1);
      });
    } finally {
      unmount();
    }
  });

  it('falls back to refreshing timeouts, class timeouts, and class cards when dispatched as a plain Event', async () => {
    const { unmount } = renderHook(() =>
      useBehaviorData({
        enabled: true,
        selectedClassId: 101,
        isLiveConnected: true,
        isLwView: false,
      }),
    );

    try {
      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassCards).toHaveBeenCalledTimes(1);
      });

      vi.mocked(api.getActiveTimeouts).mockClear();
      vi.mocked(api.getClassTimeouts).mockClear();
      vi.mocked(api.getClassCards).mockClear();

      act(() => {
        window.dispatchEvent(new Event('smile:timeouts-updated'));
      });

      await waitFor(() => {
        expect(api.getActiveTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassTimeouts).toHaveBeenCalledTimes(1);
        expect(api.getClassCards).toHaveBeenCalledTimes(1);
      });
    } finally {
      unmount();
    }
  });
});
