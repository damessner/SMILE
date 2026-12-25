import type { LiveSyncEvent } from '../hooks/useLiveSync';

export interface RunRefreshOptions {
  /**
   * When true (e.g. a remote WebSocket broadcast), if a refresh for this key is
   * already in flight, schedule exactly one trailing rerun after it finishes.
   * When false (default), coalesce onto the active in-flight promise.
   */
  rerunIfInFlight?: boolean;
}

export interface LocalMutationMatcher {
  entityId?: string;
  pupilId?: number;
  classId?: number;
  teacherId?: number;
}

export interface LocalMutationHandle {
  recordEntityId: (entityId: string | undefined | null) => void;
  finish: () => void;
}

interface InFlightEntry {
  promise: Promise<void>;
  pendingRerunFetcher: (() => Promise<void>) | null;
  trailingPromise: Promise<void> | null;
}

interface LocalMutationRecord {
  id: number;
  remainingTypes: Set<string>;
  entityIds: Set<string>;
  pupilId?: number;
  classId?: number;
  teacherId?: number;
  active: boolean;
  expiresAt: number;
}

const LOCAL_ECHO_WINDOW_MS = 2_000;
const DUPLICATE_TIMEOUT_WITH_ID_WINDOW_MS = 1_000;
const DUPLICATE_TIMEOUT_NO_ID_WINDOW_MS = 500;

const TIMEOUT_EVENT_TYPES = new Set([
  'TIMEOUT_ISSUED',
  'TIMEOUT_CHECKED_IN',
  'TIMEOUT_RESOLVED',
  'TIMEOUT_NO_SHOW',
  'TIMEOUT_OVERDUE',
  'TIMEOUT_UPDATED',
  'TIMEOUT_DELETED',
  'TIMEOUT_ESCALATION_UPDATED',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function extractEventMetadata(event: LiveSyncEvent): {
  type: string;
  entityId?: string;
  pupilId?: number;
  classId?: number;
  teacherId?: number;
} {
  const raw = event as Record<string, unknown>;
  const card = isRecord(raw.card) ? raw.card : undefined;
  const incident = isRecord(raw.incident) ? raw.incident : undefined;
  const escalation = isRecord(raw.escalation) ? raw.escalation : undefined;

  const entityId =
    readString(card?.id) ??
    readString(raw.cardId) ??
    readString(incident?.id) ??
    readString(raw.incidentId) ??
    readString(escalation?.id) ??
    readString(raw.id);

  const pupilId =
    readNumber(card?.pupilId) ??
    readNumber(card?.pupil_id) ??
    readNumber(incident?.pupilId) ??
    readNumber(incident?.pupil_id) ??
    readNumber(escalation?.pupilId) ??
    readNumber(raw.pupilId);

  const classId =
    readNumber(card?.classId) ??
    readNumber(card?.class_id) ??
    readNumber(incident?.classId) ??
    readNumber(incident?.class_id) ??
    readNumber(raw.classId);

  const teacherId =
    readNumber(card?.teacherId) ??
    readNumber(card?.teacher_id) ??
    readNumber(incident?.sentByTeacherId) ??
    readNumber(incident?.sent_by_teacher_id) ??
    readNumber(raw.teacherId);

  return { type: event.type, entityId, pupilId, classId, teacherId };
}

export interface RefreshCoordinator {
  run: (
    key: string,
    fetcher: () => Promise<void>,
    options?: RunRefreshOptions,
  ) => Promise<void>;
  beginLocalMutation: (
    eventTypes: readonly string[],
    matcher?: LocalMutationMatcher,
  ) => LocalMutationHandle;
  isDuplicateBroadcast: (event: LiveSyncEvent) => boolean;
  consumeLocalEcho: (event: LiveSyncEvent) => boolean;
  reset: () => void;
}

/**
 * Coordinates client-side resource refreshes across hooks and WebSocket listeners:
 * 1. Deduplicates concurrent in-flight fetches per resource key.
 * 2. Preserves single-trailing-rerun semantics when remote WS events arrive mid-flight.
 * 3. Deduplicates dual-room WebSocket timeout broadcasts (selectedClassId + room 999).
 * 4. Coalesces/suppresses the initiating tab's own WebSocket echo during local mutations.
 */
export function createRefreshCoordinator(
  now: () => number = () => Date.now(),
): RefreshCoordinator {
  const inFlight = new Map<string, InFlightEntry>();
  const localMutations: LocalMutationRecord[] = [];
  const recentBroadcasts = new Map<string, number>();
  let nextMutationId = 1;

  const pruneExpired = (ts: number) => {
    for (let i = localMutations.length - 1; i >= 0; i -= 1) {
      const record = localMutations[i]!;
      if ((!record.active && record.expiresAt <= ts) || record.remainingTypes.size === 0) {
        localMutations.splice(i, 1);
      }
    }
    for (const [fingerprint, expiresAt] of recentBroadcasts) {
      if (expiresAt <= ts) {
        recentBroadcasts.delete(fingerprint);
      }
    }
  };

  const run = (
    key: string,
    fetcher: () => Promise<void>,
    options?: RunRefreshOptions,
  ): Promise<void> => {
    const existing = inFlight.get(key);
    if (existing) {
      if (options?.rerunIfInFlight) {
        existing.pendingRerunFetcher = fetcher;
        if (!existing.trailingPromise) {
          existing.trailingPromise = existing.promise.then(() => {
            const nextFetcher = existing.pendingRerunFetcher;
            existing.pendingRerunFetcher = null;
            existing.trailingPromise = null;
            if (!nextFetcher) return;
            return run(key, nextFetcher);
          });
        }
        return existing.trailingPromise;
      }
      return existing.promise;
    }

    const entry: InFlightEntry = {
      promise: Promise.resolve(),
      pendingRerunFetcher: null,
      trailingPromise: null,
    };

    let rawPromise: Promise<void>;
    try {
      rawPromise = Promise.resolve(fetcher());
    } catch (err) {
      rawPromise = Promise.reject(err);
    }

    const exec = rawPromise.finally(() => {
      if (inFlight.get(key) === entry) {
        inFlight.delete(key);
      }
    });

    entry.promise = exec;
    inFlight.set(key, entry);
    return exec;
  };

  const beginLocalMutation = (
    eventTypes: readonly string[],
    matcher: LocalMutationMatcher = {},
  ): LocalMutationHandle => {
    const ts = now();
    pruneExpired(ts);

    const record: LocalMutationRecord = {
      id: nextMutationId++,
      remainingTypes: new Set(eventTypes),
      entityIds: new Set(matcher.entityId ? [matcher.entityId] : []),
      pupilId: matcher.pupilId,
      classId: matcher.classId,
      teacherId: matcher.teacherId,
      active: true,
      expiresAt: ts + LOCAL_ECHO_WINDOW_MS,
    };
    localMutations.push(record);

    return {
      recordEntityId: (entityId) => {
        if (typeof entityId === 'string' && entityId.length > 0) {
          record.entityIds.add(entityId);
        }
      },
      finish: () => {
        record.active = false;
        record.expiresAt = now() + LOCAL_ECHO_WINDOW_MS;
      },
    };
  };

  const isDuplicateBroadcast = (event: LiveSyncEvent): boolean => {
    if (!TIMEOUT_EVENT_TYPES.has(event.type)) return false;

    const ts = now();
    pruneExpired(ts);

    const meta = extractEventMetadata(event);
    const fingerprint = `${meta.type}:${meta.entityId ?? ''}`;
    const existingExpiry = recentBroadcasts.get(fingerprint);
    if (existingExpiry !== undefined && existingExpiry > ts) {
      return true;
    }

    const ttl = meta.entityId
      ? DUPLICATE_TIMEOUT_WITH_ID_WINDOW_MS
      : DUPLICATE_TIMEOUT_NO_ID_WINDOW_MS;
    recentBroadcasts.set(fingerprint, ts + ttl);
    return false;
  };

  const consumeLocalEcho = (event: LiveSyncEvent): boolean => {
    const ts = now();
    pruneExpired(ts);

    const meta = extractEventMetadata(event);

    for (let i = 0; i < localMutations.length; i += 1) {
      const record = localMutations[i]!;
      if (!record.remainingTypes.has(meta.type)) continue;
      if (!record.active && record.expiresAt <= ts) continue;

      // If both sides carry an entityId and they disagree, this belongs to a remote edit.
      if (meta.entityId && record.entityIds.size > 0 && !record.entityIds.has(meta.entityId)) {
        continue;
      }
      // If both sides carry a teacherId and they disagree, a colleague initiated this event.
      if (
        meta.teacherId !== undefined &&
        record.teacherId !== undefined &&
        meta.teacherId !== record.teacherId
      ) {
        continue;
      }
      // If both sides carry a pupilId and they disagree, this is for a different pupil.
      if (
        meta.pupilId !== undefined &&
        record.pupilId !== undefined &&
        meta.pupilId !== record.pupilId
      ) {
        continue;
      }
      // If both sides carry a classId and they disagree, this is for a different class.
      if (
        meta.classId !== undefined &&
        record.classId !== undefined &&
        meta.classId !== record.classId
      ) {
        continue;
      }

      // Matched the local mutation's expected echo: consume this event type once so
      // a subsequent remote edit of the same type is not swallowed.
      record.remainingTypes.delete(meta.type);
      if (record.remainingTypes.size === 0) {
        localMutations.splice(i, 1);
      }
      return true;
    }

    return false;
  };

  const reset = () => {
    inFlight.clear();
    localMutations.length = 0;
    recentBroadcasts.clear();
  };

  return {
    run,
    beginLocalMutation,
    isDuplicateBroadcast,
    consumeLocalEcho,
    reset,
  };
}
