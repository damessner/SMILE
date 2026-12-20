import { useCallback, useEffect, useState } from 'react';
import { getTimeoutEscalations } from '../../services/api';
import type { User } from '../../types';
import type { TimeoutsUpdatedEventDetail } from './useAppLiveSync';

function shouldRefreshTimeoutEscalations(
  detail: TimeoutsUpdatedEventDetail | null | undefined,
): boolean {
  if (!detail) return true;
  if (detail.eventType === 'TIMEOUT_ESCALATION_UPDATED') return true;
  if (detail.eventType === 'TIMEOUT_DELETED') {
    return detail.kind !== 'cooldown';
  }
  if (detail.eventType === 'TIMEOUT_ISSUED') {
    return detail.kind !== 'cooldown' && detail.isEscalationTriggered !== false;
  }
  return false;
}

/**
 * Pending time-out escalation count for the school leadership badge. Loaded only for
 * leadership accounts that are not forced to change their password.
 */
export function useTimeoutEscalations(currentUser: User | null, isSchoolLeadership: boolean) {
  const [pendingTimeoutCount, setPendingTimeoutCount] = useState(0);

  const refreshPendingTimeoutCount = useCallback(() => {
    getTimeoutEscalations()
      .then((res) => setPendingTimeoutCount(res.totalPendingCount || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (currentUser && !currentUser.mustChangePassword && isSchoolLeadership) {
      refreshPendingTimeoutCount();
    } else {
      // Not (or no longer) a leadership session: the badge must not keep
      // showing the previous account's pending count.
      setPendingTimeoutCount(0);
    }
  }, [currentUser, isSchoolLeadership, refreshPendingTimeoutCount]);

  useEffect(() => {
    if (!currentUser || currentUser.mustChangePassword || !isSchoolLeadership) return;
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<TimeoutsUpdatedEventDetail | null | undefined>).detail;
      if (shouldRefreshTimeoutEscalations(detail)) {
        refreshPendingTimeoutCount();
      }
    };
    window.addEventListener('smile:timeouts-updated', refresh);
    return () => window.removeEventListener('smile:timeouts-updated', refresh);
  }, [currentUser, isSchoolLeadership, refreshPendingTimeoutCount]);

  return { pendingTimeoutCount, refreshPendingTimeoutCount };
}
