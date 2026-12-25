import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../services/api';
import type { User } from '../../types';
import type { TimeoutsUpdatedEventDetail } from './useAppLiveSync';
import { useTimeoutEscalations } from './useTimeoutEscalations';

vi.mock('../../services/api', () => ({
  getTimeoutEscalations: vi.fn(),
}));

const leadershipUser: User = {
  id: 'leader-1',
  username: 'headmaster',
  role: 'admin',
  teacherId: 1,
  mustChangePassword: false,
};

describe('useTimeoutEscalations smile:timeouts-updated scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getTimeoutEscalations).mockResolvedValue({
      pendingEscalations: [],
      handledEscalations: [],
      totalPendingCount: 0,
    });
  });

  it('skips getTimeoutEscalations for non-escalation events and cooldowns', async () => {
    const { unmount } = renderHook(() => useTimeoutEscalations(leadershipUser, true));

    try {
      await waitFor(() => {
        expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(1);
      });
      vi.mocked(api.getTimeoutEscalations).mockClear();

      const ignoredDetails: TimeoutsUpdatedEventDetail[] = [
        { eventType: 'TIMEOUT_CHECKED_IN', classId: 202 },
        { eventType: 'TIMEOUT_RESOLVED', classId: 202 },
        { eventType: 'TIMEOUT_NO_SHOW', classId: 202 },
        { eventType: 'TIMEOUT_OVERDUE', classId: 202 },
        {
          eventType: 'TIMEOUT_ISSUED',
          classId: 202,
          kind: 'cooldown',
          isEscalationTriggered: false,
        },
        { eventType: 'TIMEOUT_ISSUED', classId: 202, kind: 'cooldown' },
        {
          eventType: 'TIMEOUT_ISSUED',
          classId: 202,
          kind: 'timeout',
          isEscalationTriggered: false,
        },
        { eventType: 'TIMEOUT_DELETED', classId: 202, kind: 'cooldown' },
      ];

      act(() => {
        for (const detail of ignoredDetails) {
          window.dispatchEvent(
            new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', { detail }),
          );
        }
      });

      expect(api.getTimeoutEscalations).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('refetches getTimeoutEscalations for escalation updates, non-cooldown deletes, milestone issues, and plain events', async () => {
    const { unmount } = renderHook(() => useTimeoutEscalations(leadershipUser, true));

    try {
      await waitFor(() => {
        expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(1);
      });
      vi.mocked(api.getTimeoutEscalations).mockClear();

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: { eventType: 'TIMEOUT_ESCALATION_UPDATED', classId: 202 },
          }),
        );
      });
      expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(1);

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: { eventType: 'TIMEOUT_DELETED', classId: 202, kind: 'timeout' },
          }),
        );
      });
      expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(2);

      act(() => {
        window.dispatchEvent(
          new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
            detail: {
              eventType: 'TIMEOUT_ISSUED',
              classId: 202,
              kind: 'timeout',
              isEscalationTriggered: true,
            },
          }),
        );
      });
      expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(3);

      // Plain Event fallback without detail still triggers a refresh
      act(() => {
        window.dispatchEvent(new Event('smile:timeouts-updated'));
      });
      expect(api.getTimeoutEscalations).toHaveBeenCalledTimes(4);
    } finally {
      unmount();
    }
  });
});
