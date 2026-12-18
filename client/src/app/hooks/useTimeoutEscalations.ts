import { useCallback, useEffect, useState } from 'react';
import { getTimeoutEscalations, type TimeoutEscalationsResponse } from '../../services/api';
import type { User } from '../../types';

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
    const refresh = () => refreshPendingTimeoutCount();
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
