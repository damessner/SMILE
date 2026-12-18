import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PupilWithData, SchoolClass, User } from '../../types';
import type { TimeoutItem } from './useBehaviorData';

export const HANDOFF_WINDOW_MS = 4 * 60 * 60 * 1000;
export const DISMISSED_HANDOFF_RETENTION_MS = 24 * 60 * 60 * 1000;

const STORAGE_KEY_PREFIX = 'smile_dismissed_handoffs_v1';

export interface HandoffAlert {
  id: string;
  status: 'no_show' | 'resolved';
  pupilName: string;
  className: string;
  resolvedAt: string;
  resolutionNote: string | null;
  resolvedByShort: string | null;
}

export function getDismissedHandoffsStorageKey(userId?: string | null): string {
  return userId ? `${STORAGE_KEY_PREFIX}:${userId}` : STORAGE_KEY_PREFIX;
}

export function pruneDismissedHandoffs(
  entries: Record<string, unknown>,
  now: number = Date.now(),
): { pruned: Record<string, number>; changed: boolean } {
  const pruned: Record<string, number> = {};
  let changed = false;

  for (const [id, value] of Object.entries(entries)) {
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      now - value <= DISMISSED_HANDOFF_RETENTION_MS
    ) {
      pruned[id] = value;
    } else {
      changed = true;
    }
  }

  return { pruned, changed };
}

export function readDismissedHandoffs(
  storageKey: string,
  now: number = Date.now(),
): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      window.localStorage.removeItem(storageKey);
      return {};
    }
    const { pruned, changed } = pruneDismissedHandoffs(
      parsed as Record<string, unknown>,
      now,
    );
    if (changed) {
      if (Object.keys(pruned).length === 0) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, JSON.stringify(pruned));
      }
    }
    return pruned;
  } catch {
    return {};
  }
}

export function writeDismissedHandoffs(
  storageKey: string,
  entries: Record<string, number>,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (Object.keys(entries).length === 0) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(entries));
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export interface DeriveHandoffAlertsInput {
  classTimeouts: TimeoutItem[];
  timeoutHistory: TimeoutItem[];
  pupils: Array<Pick<PupilWithData, 'id' | 'fullName'>>;
  classes: Array<Pick<SchoolClass, 'id' | 'name'>>;
  selectedClassId: number | null;
  currentTeacherId: number | null | undefined;
  dismissedIds: Record<string, number>;
  now?: number;
}

function mergeTimeoutItems(existing: TimeoutItem, incoming: TimeoutItem): TimeoutItem {
  return {
    ...existing,
    ...incoming,
    pupil_name: incoming.pupil_name?.trim() || existing.pupil_name?.trim() || '',
    class_name: incoming.class_name?.trim() || existing.class_name?.trim() || '',
    resolution_note: incoming.resolution_note?.trim() || existing.resolution_note?.trim() || '',
    resolved_by_short:
      incoming.resolved_by_short?.trim() || existing.resolved_by_short?.trim() || null,
    resolved_at: incoming.resolved_at || existing.resolved_at,
  };
}

export function deriveHandoffAlerts({
  classTimeouts,
  timeoutHistory,
  pupils,
  classes,
  selectedClassId,
  currentTeacherId,
  dismissedIds,
  now = Date.now(),
}: DeriveHandoffAlertsInput): HandoffAlert[] {
  const byId = new Map<string, TimeoutItem>();
  for (const item of classTimeouts) {
    if (!item?.id) continue;
    const prev = byId.get(item.id);
    byId.set(item.id, prev ? mergeTimeoutItems(prev, item) : item);
  }
  for (const item of timeoutHistory) {
    if (!item?.id) continue;
    const prev = byId.get(item.id);
    byId.set(item.id, prev ? mergeTimeoutItems(prev, item) : item);
  }

  if (byId.size === 0) return [];

  const pupilNameById = new Map<number, string>();
  for (const pupil of pupils) {
    pupilNameById.set(pupil.id, pupil.fullName);
  }

  const classNameById = new Map<number, string>();
  for (const cls of classes) {
    classNameById.set(cls.id, cls.name);
  }

  const alerts: Array<HandoffAlert & { sortTs: number }> = [];

  for (const item of byId.values()) {
    if (item.status !== 'no_show' && item.status !== 'resolved') continue;
    if (Object.prototype.hasOwnProperty.call(dismissedIds, item.id)) continue;

    const targetsCurrentTeacher =
      currentTeacherId != null && item.sent_by_teacher_id === currentTeacherId;
    const targetsActiveClass = selectedClassId != null && item.class_id === selectedClassId;
    if (!targetsCurrentTeacher && !targetsActiveClass) continue;

    const timestampStr = item.resolved_at || item.recorded_at || item.sent_at;
    const ts = Date.parse(timestampStr);
    if (!Number.isFinite(ts)) continue;
    if (now - ts > HANDOFF_WINDOW_MS) continue;

    const pupilName =
      item.pupil_name?.trim() || pupilNameById.get(item.pupil_id) || 'Schüler*in';
    const className = item.class_name?.trim() || classNameById.get(item.class_id) || '';
    const resolutionNote = item.resolution_note?.trim() || null;
    const resolvedByShort = item.resolved_by_short?.trim() || null;

    alerts.push({
      id: item.id,
      status: item.status,
      pupilName,
      className,
      resolvedAt: timestampStr,
      resolutionNote,
      resolvedByShort,
      sortTs: ts,
    });
  }

  alerts.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'no_show' ? -1 : 1;
    }
    return b.sortTs - a.sortTs;
  });

  return alerts.map(({ sortTs: _sortTs, ...alert }) => alert);
}

export interface UseHandoffAlertsOptions {
  classTimeouts: TimeoutItem[];
  timeoutHistory: TimeoutItem[];
  pupils: PupilWithData[];
  classes: SchoolClass[];
  selectedClassId: number | null;
  currentUser: User | null;
}

export function useHandoffAlerts({
  classTimeouts,
  timeoutHistory,
  pupils,
  classes,
  selectedClassId,
  currentUser,
}: UseHandoffAlertsOptions) {
  const storageKey = getDismissedHandoffsStorageKey(currentUser?.id);
  const [dismissedIds, setDismissedIds] = useState<Record<string, number>>(() =>
    readDismissedHandoffs(storageKey),
  );

  useEffect(() => {
    setDismissedIds(readDismissedHandoffs(storageKey));
  }, [storageKey]);

  const alerts = useMemo(
    () =>
      deriveHandoffAlerts({
        classTimeouts,
        timeoutHistory,
        pupils,
        classes,
        selectedClassId,
        currentTeacherId: currentUser?.teacherId,
        dismissedIds,
      }),
    [
      classTimeouts,
      timeoutHistory,
      pupils,
      classes,
      selectedClassId,
      currentUser?.teacherId,
      dismissedIds,
    ],
  );

  const dismissAlert = useCallback(
    (id: string) => {
      setDismissedIds((prev) => {
        const now = Date.now();
        const { pruned } = pruneDismissedHandoffs({ ...prev, [id]: now }, now);
        writeDismissedHandoffs(storageKey, pruned);
        return pruned;
      });
    },
    [storageKey],
  );

  const dismissAllAlerts = useCallback(() => {
    if (alerts.length === 0) return;
    setDismissedIds((prev) => {
      const now = Date.now();
      const next: Record<string, number> = { ...prev };
      for (const alert of alerts) {
        next[alert.id] = now;
      }
      const { pruned } = pruneDismissedHandoffs(next, now);
      writeDismissedHandoffs(storageKey, pruned);
      return pruned;
    });
  }, [alerts, storageKey]);

  return {
    handoffAlerts: alerts,
    dismissHandoffAlert: dismissAlert,
    dismissAllHandoffAlerts: dismissAllAlerts,
  };
}
