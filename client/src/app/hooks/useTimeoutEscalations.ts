import { useCallback, useEffect, useState } from 'react';
import { getTimeoutEscalations, type TimeoutEscalationsResponse } from '../../services/api';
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
 * Pending time-out escalation count and records. Loaded for school leadership
 * (school-wide) and homeroom teachers (strictly scoped to their KV classes, read-only),
 * provided the account is not forced to change its password.
 */
export function useTimeoutEscalations(
  currentUser: User | null,
  isSchoolLeadership: boolean,
  hasKvClass = false,
) {
  const [pendingTimeoutCount, setPendingTimeoutCount] = useState(0);
  const [escalations, setEscalations] = useState<TimeoutEscalationsResponse | null>(null);
  const canLoadEscalations = isSchoolLeadership || hasKvClass;

  const refreshPendingTimeoutCount = useCallback(() => {
    getTimeoutEscalations()
      .then((res) => {
        setEscalations(res);
        setPendingTimeoutCount(res.totalPendingCount || 0);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (currentUser && !currentUser.mustChangePassword && canLoadEscalations) {
      refreshPendingTimeoutCount();
    } else {
      // Not (or no longer) a leadership/KV session: the badge and cached escalations
      // must not keep showing the previous account's data.
      setPendingTimeoutCount(0);
      setEscalations(null);
    }
  }, [currentUser, canLoadEscalations, refreshPendingTimeoutCount]);

  useEffect(() => {
    if (!currentUser || currentUser.mustChangePassword || !canLoadEscalations) return;
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<TimeoutsUpdatedEventDetail | null | undefined>).detail;
      if (shouldRefreshTimeoutEscalations(detail)) {
        refreshPendingTimeoutCount();
      }
    };
    window.addEventListener('smile:timeouts-updated', refresh);
    return () => window.removeEventListener('smile:timeouts-updated', refresh);
  }, [currentUser, canLoadEscalations, refreshPendingTimeoutCount]);

  return {
    pendingTimeoutCount,
    escalations,
    readOnly: escalations?.readOnly ?? !isSchoolLeadership,
    refreshPendingTimeoutCount,
  };
}
