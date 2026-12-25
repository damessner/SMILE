import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { User } from '../types';
import { batchUpdateItems, SESSION_EXPIRED_EVENT } from '../services/api';
import { isBrowserOffline } from '../services/networkErrors';
import { offlineOutbox } from '../services/offlineOutbox';

export interface SoftLock {
  pupilId: number;
  itemKey: string;
  subjectCode: string;
  teacherName: string;
  teacherShort?: string;
}

export interface ConflictEvent {
  pupilId: number;
  itemKey: string;
  subjectCode?: string;
  currentRating: string;
  currentVersion: number;
  /** Not sent by the server for every conflict (e.g. the lost-insert race). */
  updatedBy?: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Wire protocol (server → client). Field shapes mirror server/src/ws/live-sync.ts.
// ---------------------------------------------------------------------------

export interface CellLockedMessage {
  type: 'CELL_LOCKED';
  classId: number;
  subjectCode: string;
  pupilId: number;
  itemKey: string;
  teacherName: string;
  lockedAt: number;
}

export interface CellUnlockedMessage {
  type: 'CELL_UNLOCKED';
  classId: number;
  subjectCode: string;
  pupilId: number;
  itemKey: string;
}

/** Broadcast after a successful write. Also synthesized from CONFLICT and the HTTP fallback. */
export interface RatingUpdatedMessage {
  type: 'RATING_UPDATED';
  evaluationId: string;
  pupilId: number;
  itemKey: string;
  rating: string;
  version: number;
  subjectCode: string;
  updatedBy?: string;
  updatedAt?: string | null;
  /** Only set on events synthesized by the client (HTTP fallback). */
  classId?: number;
  /** Only set on events synthesized by the client (HTTP fallback). */
  itemId?: string;
}

export interface RatingAckMessage {
  type: 'RATING_ACK';
  clientMutationId: string;
}

export interface ConflictMessage {
  type: 'CONFLICT';
  message: string;
  classId: number;
  pupilId: number;
  itemKey: string;
  subjectCode: string;
  /** Absent when no evaluation row survived the conflict. */
  evaluationId?: string;
  currentRating: string;
  currentVersion: number;
  updatedBy?: string;
  updatedAt?: string | null;
  clientMutationId?: string;
}

export interface VotingLockChangedMessage {
  type: 'VOTING_LOCK_CHANGED';
  classId: number;
  isLocked: boolean;
}

export interface SyncedMessage {
  type: 'SYNCED';
  classId: number;
  isLockedByConference?: boolean;
  canRate?: boolean;
}

export interface ErrorMessage {
  type: 'ERROR';
  message?: string;
  code?: string;
  clientMutationId?: string;
  /** Set on CLASS_ACCESS_REVOKED so the client can drop only that room's rights. */
  classId?: number;
}

/** Broadcasts relayed unchanged to `onRatingUpdated`; the consumer reloads or patches the class. */
const PASSTHROUGH_LIVE_SYNC_TYPES = [
  'CARD_ISSUED',
  'CARDS_BULK_ISSUED',
  'CARD_REVOKED',
  'CARDS_BULK_REVOKED',
  'CARD_NOTE_UPDATED',
  'BATCH_ITEMS_UPDATED',
  'BATCH_DEFAULTS_APPLIED',
  'PUPIL_RANKING_SUBMITTED',
  'PUPIL_RANKING_REOPENED',
  'STATUS_UPDATED',
  'TIMEOUT_ISSUED',
  'TIMEOUT_CHECKED_IN',
  'TIMEOUT_RESOLVED',
  'TIMEOUT_NO_SHOW',
  'TIMEOUT_OVERDUE',
  'TIMEOUT_DELETED',
  'TIMEOUT_ESCALATION_UPDATED',
  'FINAL_RANK_CONFIRMED',
  'FINAL_RANK_REVOKED',
  'PUPIL_ROSTER_CHANGED',
] as const;

export type PassthroughLiveSyncType = (typeof PASSTHROUGH_LIVE_SYNC_TYPES)[number];

/**
 * One member per passthrough type, so each `type` is a unit literal and consumers that
 * exclude these types with `===` checks narrow the union to the rating event.
 */
export type PassthroughMessage = {
  [K in PassthroughLiveSyncType]: {
    type: K;
    classId?: number;
    pupilId?: number;
    /** Event-specific fields. Consumers narrow on `type` before reading them. */
    [field: string]: unknown;
  };
}[PassthroughLiveSyncType];

/** Any server → client frame this hook dispatches, discriminated on `type`. */
export type LiveSyncInbound =
  | CellLockedMessage
  | CellUnlockedMessage
  | RatingUpdatedMessage
  | RatingAckMessage
  | ConflictMessage
  | VotingLockChangedMessage
  | SyncedMessage
  | ErrorMessage
  | PassthroughMessage;

/** Payload delivered to `onRatingUpdated`. */
export type LiveSyncEvent = RatingUpdatedMessage | PassthroughMessage | ErrorMessage;

/** One row of the POST /evaluations/batch-items response, as serialised to JSON. */
interface BatchUpdatedItem {
  id: string;
  evaluationId: string;
  itemKey: string;
  rating: string;
  version: number;
  updatedAt: string;
}

interface BatchItemsResponse {
  items?: BatchUpdatedItem[];
}

/** `details` of the 409 returned by POST /evaluations/batch-items. */
interface BatchConflictDetails {
  evaluationId?: string;
  classId: number;
  pupilId: number;
  itemKey: string;
  subjectCode: string;
  currentRating?: string;
  currentVersion?: number;
  updatedAt?: string | null;
  updatedBy?: string;
}

const LIVE_SYNC_TYPES: ReadonlySet<string> = new Set<string>([
  'CELL_LOCKED',
  'CELL_UNLOCKED',
  'RATING_UPDATED',
  'RATING_ACK',
  'CONFLICT',
  'VOTING_LOCK_CHANGED',
  'SYNCED',
  'ERROR',
  ...PASSTHROUGH_LIVE_SYNC_TYPES,
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Runtime gate for a parsed frame: it must be an object whose `type` is a broadcast this
 * client handles. Per-field values are not revalidated (the handlers keep their own
 * checks where they existed before), so the predicate only vouches for the envelope.
 */
function isLiveSyncInbound(value: unknown): value is LiveSyncInbound {
  return isRecord(value) && typeof value.type === 'string' && LIVE_SYNC_TYPES.has(value.type);
}

interface RatingWritePayload {
  classId: number;
  pupilId: number;
  criterionId: string;
  itemKey: string;
  rating: string;
  expectedVersion: number;
  subjectCode: string;
}

interface PendingRatingWrite {
  resolve: () => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  payload: RatingWritePayload;
}

interface BufferedRatingWrite {
  clientMutationId: string;
  resolve: () => void;
  reject: (error: Error) => void;
  payload: RatingWritePayload;
}

const RATING_ACK_TIMEOUT_MS = 15_000;
const RECONNECT_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000] as const;
// After the fast ladder is exhausted (e.g. a long server-side database restore closes
// every socket with 1001) keep probing at this interval instead of giving up for good.
const SLOW_RETRY_INTERVAL_MS = 15_000;
let mutationSequence = 0;

function settleRatingWrite(
  pendingWrites: Map<string, PendingRatingWrite>,
  clientMutationId: unknown,
  error?: Error,
): void {
  if (typeof clientMutationId !== 'string') return;
  const pending = pendingWrites.get(clientMutationId);
  if (!pending) return;
  clearTimeout(pending.timeout);
  pendingWrites.delete(clientMutationId);
  if (error) pending.reject(error);
  else pending.resolve();
}

function rejectPendingRatingWrites(
  pendingWrites: Map<string, PendingRatingWrite>,
  message: string,
): void {
  for (const [clientMutationId] of pendingWrites) {
    settleRatingWrite(pendingWrites, clientMutationId, new Error(message));
  }
}

function rejectBufferedRatingWrites(
  bufferedWrites: BufferedRatingWrite[],
  message: string,
  code?: string,
): void {
  while (bufferedWrites.length > 0) {
    const item = bufferedWrites.shift()!;
    const err = Object.assign(new Error(message), code ? { code } : {});
    item.reject(err);
  }
}

function bufferPendingRatingWrites(
  pendingWrites: Map<string, PendingRatingWrite>,
  bufferedWrites: BufferedRatingWrite[],
): void {
  for (const [clientMutationId, pending] of pendingWrites) {
    clearTimeout(pending.timeout);
    bufferedWrites.push({
      clientMutationId,
      resolve: pending.resolve,
      reject: pending.reject,
      payload: pending.payload,
    });
  }
  pendingWrites.clear();
}

/**
 * Everything the socket knows about one subscribed class: the conference lock
 * and the caller's write permission. Keeping the two together means a verdict
 * can never leak from one class to another — the older scalar `canRate` did.
 */
export interface ClassSyncState {
  isLocked: boolean;
  canRate: boolean | null;
}

export function useLiveSync(
  classId: number | number[] | null,
  user: User | null,
  onRatingUpdated?: (data: LiveSyncEvent) => void,
  onReconnected?: () => void,
) {
  const wsRef = useRef<WebSocket | null>(null);
  const pendingRatingWritesRef = useRef(new Map<string, PendingRatingWrite>());
  const onReconnectedRef = useRef(onReconnected);
  onReconnectedRef.current = onReconnected;
  const bufferedRatingWritesRef = useRef<BufferedRatingWrite[]>([]);
  const reconnectRef = useRef<() => void>(() => {});
  const [isConnected, setIsConnected] = useState(false);
  const [softLocks, setSoftLocks] = useState<Map<string, SoftLock>>(new Map());
  const [conflict, setConflict] = useState<ConflictEvent | null>(null);
  const [classSyncState, setSyncState] = useState<Map<number, ClassSyncState>>(new Map());
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const classIds = Array.isArray(classId)
    ? classId.filter((id): id is number => typeof id === 'number' && id > 0)
    : typeof classId === 'number' && classId > 0
      ? [classId]
      : [];
  const primaryClassId = classIds[0] ?? null;
  const classIdKey = classIds.join(',');

  const isLockedByConference =
    primaryClassId != null ? (classSyncState.get(primaryClassId)?.isLocked ?? false) : false;

  // Derived per-subscription: each class keeps its own verdict, and the selected
  // class reads only its own entry. A late SYNCED for a room the teacher reads
  // but may not rate in can no longer turn the observation grid read-only.
  const classRoundLocks = useMemo(
    () => new Map(Array.from(classSyncState, ([cid, state]) => [cid, state.isLocked] as const)),
    [classSyncState],
  );
  const canRate =
    primaryClassId != null ? (classSyncState.get(primaryClassId)?.canRate ?? null) : null;

  // Merge a patch into one class's entry. Used by the message handlers and by the
  // class loader, which seeds the roster's verdict before the first SYNCED so a
  // locked class never shows a writable grid for one round trip.
  const setClassSyncState = useCallback((classId: number, patch: Partial<ClassSyncState>) => {
    setSyncState((prev) => {
      const next = new Map(prev);
      const current = next.get(classId) ?? { isLocked: false, canRate: null };
      next.set(classId, { ...current, ...patch });
      return next;
    });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Reconnect WebSocket only when classIdKey, user identity, or password-change state changes.
  useEffect(() => {
    setIsConnected(false);
    setConnectionError(null);
    setConflict(null);
    setSoftLocks(new Map());
    setSyncState(new Map());
    if (classIds.length === 0 || !user) return;

    // Do not open a socket while the account still needs a password change: the server
    // rejects those handshakes with close code 1008.
    if (user.mustChangePassword) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let disposed = false;
    let policyClosed = false;
    let retries = 0;
    let hasConnectedBefore = false;
    let needsReconnectSync = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let activeSocket: WebSocket | null = null;
    let connect: () => void;

    const flushBufferedRatingsForClass = (
      socket: WebSocket,
      syncedClassId: number,
      isLocked: boolean,
    ) => {
      if (bufferedRatingWritesRef.current.length === 0) return;
      const remaining: BufferedRatingWrite[] = [];
      const forClass: BufferedRatingWrite[] = [];
      for (const item of bufferedRatingWritesRef.current) {
        if (item.payload.classId === syncedClassId) {
          forClass.push(item);
        } else {
          remaining.push(item);
        }
      }
      bufferedRatingWritesRef.current = remaining;

      if (forClass.length === 0) return;

      if (isLocked) {
        rejectBufferedRatingWrites(
          forClass,
          'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
          'CLASS_CONFERENCE_LOCKED',
        );
        return;
      }

      for (const item of forClass) {
        if (socket.readyState !== WebSocket.OPEN) {
          bufferedRatingWritesRef.current.unshift(item);
          continue;
        }
        const timeout = setTimeout(() => {
          settleRatingWrite(
            pendingRatingWritesRef.current,
            item.clientMutationId,
            new Error('Der Server hat die Bewertung nicht bestätigt.'),
          );
        }, RATING_ACK_TIMEOUT_MS);
        pendingRatingWritesRef.current.set(item.clientMutationId, {
          resolve: item.resolve,
          reject: item.reject,
          timeout,
          payload: item.payload,
        });
        try {
          socket.send(
            JSON.stringify({
              type: 'UPDATE_RATING',
              payload: {
                ...item.payload,
                clientMutationId: item.clientMutationId,
              },
            }),
          );
        } catch (error) {
          settleRatingWrite(
            pendingRatingWritesRef.current,
            item.clientMutationId,
            error instanceof Error ? error : new Error('Bewertung konnte nicht gesendet werden.'),
          );
        }
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer) return;
      if (retries >= RECONNECT_DELAYS_MS.length) {
        // Fast ladder exhausted: report the degraded state but keep probing slowly, so a
        // connection that went away for a restore or a restart heals without a reload.
        setConnectionError('Live-Verbindung konnte nicht wiederhergestellt werden.');
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, SLOW_RETRY_INTERVAL_MS);
        return;
      }
      const delay = RECONNECT_DELAYS_MS[retries++];
      setConnectionError('Verbindung unterbrochen. Erneuter Verbindungsversuch…');
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const handleDisconnect = (socket: WebSocket, code: number, reason: string) => {
      if (disposed || activeSocket !== socket) return;
      activeSocket = null;
      wsRef.current = null;
      setIsConnected(false);
      // The lock state deliberately survives the disconnect — it fails closed and
      // SYNCED re-syncs on reopen — but the permission is forgotten: after a
      // reconnect the caller is read-only until the server says otherwise.
      setSyncState((prev) => {
        const next = new Map(prev);
        for (const [cid, state] of next) next.set(cid, { ...state, canRate: null });
        return next;
      });
      setSoftLocks(new Map());

      if (code === 1008) {
        policyClosed = true;
        rejectPendingRatingWrites(pendingRatingWritesRef.current, 'Live-Verbindung unterbrochen.');
        rejectBufferedRatingWrites(
          bufferedRatingWritesRef.current,
          'Live-Verbindung unterbrochen.',
        );
        // The server refuses the handshake outright for a read-only "Ansehen als" session
        // (index.ts). That is the mode working as designed, not a fault: showing a
        // connection error there made the promised read-only view look broken.
        if (reason.startsWith('Ansicht ist schreibgeschützt')) {
          setConnectionError(null);
          return;
        }
        setConnectionError(reason || 'Live-Verbindung abgelehnt. Bitte melden Sie sich erneut an.');
        // Keep this list in step with the 1008 reasons `index.ts` and `ensureLiveSession`
        // send. 'account deactivated' was missing, so a teacher deactivated mid-session
        // kept a dead socket and a stale identity in the SPA until a manual reload.
        if (
          [
            'session expired',
            'unauthenticated',
            'password change required',
            'account deactivated',
          ].includes(reason)
        ) {
          window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        }
        return;
      }

      // Transient disconnect: buffer in-flight rating writes instead of failing them
      // immediately so they replay in FIFO order once SYNCED arrives after reconnect.
      bufferPendingRatingWrites(pendingRatingWritesRef.current, bufferedRatingWritesRef.current);
      scheduleReconnect();
    };

    connect = () => {
      if (disposed) return;
      try {
        // Cookie auth remains same-origin; user identity is never sent in the
        // subscription message and every reconnect resubscribes to this class.
        const ws = new WebSocket(wsUrl);
        activeSocket = ws;
        wsRef.current = ws;

        ws.onopen = () => {
          if (hasConnectedBefore) {
            needsReconnectSync = true;
          }
          hasConnectedBefore = true;
          setIsConnected(true);
          for (const cid of classIds) {
            ws.send(JSON.stringify({ type: 'SUBSCRIBE_CLASS', payload: { classId: cid } }));
          }
        };

        ws.onmessage = (event) => {
          try {
            const parsed: unknown = JSON.parse(String(event.data));
            if (!isLiveSyncInbound(parsed)) {
              // Unknown or malformed envelope: log and drop, never dispatch.
              console.warn(
                'Unknown live sync message type:',
                isRecord(parsed) ? parsed.type : undefined,
              );
              return;
            }
            const msg = parsed;

            switch (msg.type) {
              case 'CELL_LOCKED': {
                if (typeof msg.subjectCode !== 'string') break;
                const key = `${msg.subjectCode}|${msg.pupilId}|${msg.itemKey}`;
                setSoftLocks((prev) => {
                  const next = new Map(prev);
                  next.set(key, {
                    pupilId: msg.pupilId,
                    itemKey: msg.itemKey,
                    subjectCode: msg.subjectCode,
                    teacherName: msg.teacherName,
                  });
                  return next;
                });
                break;
              }

              case 'CELL_UNLOCKED': {
                if (typeof msg.subjectCode !== 'string') break;
                const key = `${msg.subjectCode}|${msg.pupilId}|${msg.itemKey}`;
                setSoftLocks((prev) => {
                  const next = new Map(prev);
                  next.delete(key);
                  return next;
                });
                break;
              }

              case 'RATING_UPDATED': {
                onRatingUpdated?.(msg);
                if (typeof msg.subjectCode === 'string') {
                  const key = `${msg.subjectCode}|${msg.pupilId}|${msg.itemKey}`;
                  setSoftLocks((prev) => {
                    const next = new Map(prev);
                    next.delete(key);
                    return next;
                  });
                }
                break;
              }

              case 'RATING_ACK': {
                settleRatingWrite(pendingRatingWritesRef.current, msg.clientMutationId);
                break;
              }

              case 'CONFLICT': {
                settleRatingWrite(
                  pendingRatingWritesRef.current,
                  msg.clientMutationId,
                  new Error(msg.message || 'Die Bewertung wurde zwischenzeitlich geändert.'),
                );
                setConflict({
                  pupilId: msg.pupilId,
                  itemKey: msg.itemKey,
                  subjectCode: msg.subjectCode,
                  currentRating: msg.currentRating,
                  currentVersion: msg.currentVersion,
                  updatedBy: msg.updatedBy,
                  message: msg.message,
                });
                const reconcilesOneCell =
                  typeof msg.currentRating === 'string' && typeof msg.currentVersion === 'number';
                if (msg.evaluationId && reconcilesOneCell && typeof msg.subjectCode === 'string') {
                  onRatingUpdated?.({
                    type: 'RATING_UPDATED',
                    evaluationId: msg.evaluationId,
                    pupilId: msg.pupilId,
                    itemKey: msg.itemKey,
                    rating: msg.currentRating,
                    version: msg.currentVersion,
                    updatedBy: msg.updatedBy,
                    updatedAt: msg.updatedAt,
                    subjectCode: msg.subjectCode,
                  });
                } else if (typeof msg.classId === 'number' && typeof msg.subjectCode === 'string') {
                  // No evaluation row survived the conflict, so there is nothing to patch
                  // cell-by-cell — the local copy of this pupil's evaluation is stale in
                  // unknown ways. Reload the class instead of leaving the wrong values up.
                  onRatingUpdated?.({
                    type: 'BATCH_ITEMS_UPDATED',
                    classId: msg.classId,
                    pupilId: msg.pupilId,
                    subjectCode: msg.subjectCode,
                  });
                }
                break;
              }

              case 'VOTING_LOCK_CHANGED': {
                if (typeof msg.classId === 'number') {
                  // The server broadcasts the *effective* lock state (round OR
                  // class), which is exactly what this entry stores.
                  setClassSyncState(msg.classId, {
                    isLocked: Boolean(msg.isLocked),
                  });
                }
                break;
              }

              // Server confirms the room and the caller's write permission.
              case 'SYNCED': {
                const locked = Boolean(msg.isLockedByConference);
                if (typeof msg.classId === 'number') {
                  setClassSyncState(msg.classId, {
                    isLocked: locked,
                    canRate: typeof msg.canRate === 'boolean' ? msg.canRate : null,
                  });
                }
                setConnectionError(null);
                retries = 0;
                if (needsReconnectSync) {
                  needsReconnectSync = false;
                  onReconnectedRef.current?.();
                }
                if (typeof msg.classId === 'number') {
                  flushBufferedRatingsForClass(ws, msg.classId, locked);
                }
                break;
              }

              case 'CARD_ISSUED':
              case 'CARDS_BULK_ISSUED':
              case 'CARD_REVOKED':
              case 'CARDS_BULK_REVOKED':
              case 'CARD_NOTE_UPDATED':
              case 'BATCH_ITEMS_UPDATED':
              case 'BATCH_DEFAULTS_APPLIED':
              case 'PUPIL_RANKING_SUBMITTED':
              case 'PUPIL_RANKING_REOPENED':
              case 'STATUS_UPDATED':
              case 'TIMEOUT_ISSUED':
              case 'TIMEOUT_CHECKED_IN':
              case 'TIMEOUT_RESOLVED':
              case 'TIMEOUT_NO_SHOW':
              case 'TIMEOUT_OVERDUE':
              case 'TIMEOUT_DELETED':
              case 'TIMEOUT_ESCALATION_UPDATED':
              case 'FINAL_RANK_CONFIRMED':
              case 'FINAL_RANK_REVOKED':
              case 'PUPIL_ROSTER_CHANGED': {
                onRatingUpdated?.(msg);
                break;
              }

              case 'ERROR': {
                settleRatingWrite(
                  pendingRatingWritesRef.current,
                  msg.clientMutationId,
                  new Error(msg.message || 'Die Bewertung konnte nicht gespeichert werden.'),
                );
                if (msg.code === 'CLASS_ACCESS_REVOKED' && typeof msg.classId === 'number') {
                  // The server evicted this socket from the room: drop the
                  // writable state for that class immediately and let the app
                  // reload it (which surfaces the 403). Without this the grid
                  // stayed writable-looking with a stale roster on screen.
                  setClassSyncState(msg.classId, { canRate: false });
                  onRatingUpdated?.(msg);
                }
                if (msg.code === 'ACCOUNT_DEACTIVATED') {
                  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
                  ws.close(1008, 'account deactivated');
                }
                if (typeof msg.clientMutationId !== 'string') {
                  setConnectionError(
                    msg.message || 'Live-Sync-Anfrage konnte nicht verarbeitet werden.',
                  );
                  if (msg.code === 'PASSWORD_CHANGE_REQUIRED') {
                    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
                    ws.close(1008, 'password change required');
                  }
                }
                console.warn('Live sync error:', msg.message);
                break;
              }

              default: {
                // Unreachable: isLiveSyncInbound admits only the types handled above.
                const unhandled: never = msg;
                console.warn(
                  'Unknown live sync message type:',
                  (unhandled as { type?: unknown }).type,
                );
                break;
              }
            }
          } catch (e) {
            console.error('Failed to parse WebSocket message', e);
          }
        };

        ws.onclose = (ev) => handleDisconnect(ws, ev.code, ev.reason || '');
        ws.onerror = () => {
          setConnectionError('Fehler in der Live-Verbindung.');
          try {
            ws.close();
          } catch {
            handleDisconnect(ws, 1006, 'network error');
          }
        };
      } catch {
        setIsConnected(false);
        scheduleReconnect();
      }
    };

    const triggerReconnect = () => {
      if (disposed || policyClosed) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      retries = 0;
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        return;
      }
      if (activeSocket) {
        const stale = activeSocket;
        activeSocket = null;
        wsRef.current = null;
        try {
          stale.close(1000, 'manual reconnect');
        } catch {
          // Ignore close errors on already-broken sockets.
        }
      }
      setConnectionError('Verbindung wird wiederhergestellt…');
      connect();
    };

    reconnectRef.current = triggerReconnect;

    const handleBrowserOnline = () => {
      if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
        triggerReconnect();
      }
    };
    window.addEventListener('online', handleBrowserOnline);

    connect();

    return () => {
      disposed = true;
      reconnectRef.current = () => {};
      window.removeEventListener('online', handleBrowserOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const socket = activeSocket;
      activeSocket = null;
      wsRef.current = null;
      if (socket) socket.close(1000, 'unmount');
      rejectPendingRatingWrites(pendingRatingWritesRef.current, 'Live-Verbindung beendet.');
      rejectBufferedRatingWrites(bufferedRatingWritesRef.current, 'Live-Verbindung beendet.');
    };
  }, [classIdKey, user?.id, user?.mustChangePassword, onRatingUpdated]);

  const reconnect = useCallback(() => {
    reconnectRef.current();
  }, []);

  const sendFocus = useCallback(
    (pupilId: number, itemKey: string, subjectCode: string) => {
      if (wsRef.current?.readyState === WebSocket.OPEN && primaryClassId) {
        wsRef.current.send(
          JSON.stringify({
            type: 'CELL_FOCUS',
            payload: { classId: primaryClassId, pupilId, itemKey, subjectCode },
          }),
        );
      }
    },
    [primaryClassId],
  );

  const sendBlur = useCallback(
    (pupilId: number, itemKey: string, subjectCode: string) => {
      if (wsRef.current?.readyState === WebSocket.OPEN && primaryClassId) {
        wsRef.current.send(
          JSON.stringify({
            type: 'CELL_BLUR',
            payload: { classId: primaryClassId, pupilId, itemKey, subjectCode },
          }),
        );
      }
    },
    [primaryClassId],
  );

  const sendRating = useCallback(
    (
      pupilId: number,
      criterionId: string,
      itemKey: string,
      rating: string,
      expectedVersion: number,
      subjectCode: string,
    ): Promise<void> => {
      if (!primaryClassId)
        return Promise.reject(new Error('Keine Klasse für die Bewertung ausgewählt.'));

      const payload: RatingWritePayload = {
        classId: primaryClassId,
        pupilId,
        criterionId,
        itemKey,
        rating,
        expectedVersion,
        subjectCode,
      };

      const sendViaHttpFallback = () =>
        batchUpdateItems(pupilId, primaryClassId, subjectCode, [
          { criterionId, itemKey, rating, version: expectedVersion },
        ])
          .then((result: BatchItemsResponse) => {
            const items = result?.items;
            const updatedItem = Array.isArray(items)
              ? items.find((item) => item?.itemKey === itemKey)
              : undefined;
            if (updatedItem) {
              onRatingUpdated?.({
                type: 'RATING_UPDATED',
                evaluationId: updatedItem.evaluationId,
                pupilId,
                // The subscribed class, not the hook argument (which may be an array of rooms).
                classId: primaryClassId,
                itemId: updatedItem.id,
                itemKey: updatedItem.itemKey,
                rating: updatedItem.rating,
                version: updatedItem.version,
                updatedAt: updatedItem.updatedAt,
                subjectCode,
              });
            } else {
              // Keep the disconnected client consistent even if a compatible server
              // responds without the newer item representation.
              onRatingUpdated?.({
                type: 'BATCH_ITEMS_UPDATED',
                classId: primaryClassId,
                pupilId,
                subjectCode,
              });
            }
          })
          .catch((error: unknown) => {
            const conflict = error as {
              code?: unknown;
              details?: BatchConflictDetails;
              message?: unknown;
            };
            const details = conflict?.details;
            if (conflict?.code === 'CONFLICT' && typeof details?.subjectCode === 'string') {
              setConflict({
                pupilId: typeof details.pupilId === 'number' ? details.pupilId : pupilId,
                itemKey: typeof details.itemKey === 'string' ? details.itemKey : itemKey,
                subjectCode: details.subjectCode,
                currentRating:
                  typeof details.currentRating === 'string' ? details.currentRating : '',
                currentVersion:
                  typeof details.currentVersion === 'number'
                    ? details.currentVersion
                    : expectedVersion,
                updatedBy: details.updatedBy,
                message:
                  typeof conflict.message === 'string' && conflict.message
                    ? conflict.message
                    : 'Die Bewertung wurde zwischenzeitlich geändert.',
              });
              if (
                typeof details.evaluationId === 'string' &&
                typeof details.currentRating === 'string' &&
                typeof details.currentVersion === 'number'
              ) {
                onRatingUpdated?.({
                  type: 'RATING_UPDATED',
                  evaluationId: details.evaluationId,
                  pupilId: details.pupilId,
                  itemKey: details.itemKey,
                  rating: details.currentRating,
                  version: details.currentVersion,
                  updatedAt: details.updatedAt,
                  updatedBy: details.updatedBy,
                  subjectCode: details.subjectCode,
                });
              } else if (
                typeof details.classId === 'number' &&
                typeof details.pupilId === 'number'
              ) {
                // Either the item row vanished or the server reported no current version.
                // Guessing a cell value here would overwrite a colleague's work in the UI
                // only, so the class is reloaded from the server instead.
                onRatingUpdated?.({
                  type: 'BATCH_ITEMS_UPDATED',
                  classId: details.classId,
                  pupilId: details.pupilId,
                  subjectCode: details.subjectCode,
                });
              }
            }
            throw error;
          });

      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        const clientMutationId = `${Date.now().toString(36)}-${(++mutationSequence).toString(36)}`;
        return new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            settleRatingWrite(
              pendingRatingWritesRef.current,
              clientMutationId,
              new Error('Der Server hat die Bewertung nicht bestätigt.'),
            );
          }, RATING_ACK_TIMEOUT_MS);
          pendingRatingWritesRef.current.set(clientMutationId, {
            resolve,
            reject,
            timeout,
            payload,
          });

          try {
            ws.send(
              JSON.stringify({
                type: 'UPDATE_RATING',
                payload: {
                  ...payload,
                  clientMutationId,
                },
              }),
            );
          } catch (error) {
            settleRatingWrite(
              pendingRatingWritesRef.current,
              clientMutationId,
              error instanceof Error ? error : new Error('Bewertung konnte nicht gesendet werden.'),
            );
          }
        });
      }

      if (isBrowserOffline()) {
        offlineOutbox.enqueue({
          kind: 'rating',
          label: `Bewertung (${subjectCode})`,
          detail: `${subjectCode} · ${rating}`,
          classId: primaryClassId,
          path: '/evaluations/batch-items',
          payload: {
            pupilId,
            classId: primaryClassId,
            subjectCode,
            items: [{ criterionId, itemKey, rating, version: expectedVersion }],
          },
        });
        return Promise.resolve();
      }

      return sendViaHttpFallback();
    },
    [primaryClassId, onRatingUpdated],
  );

  return {
    isConnected,
    softLocks,
    conflict,
    clearConflict: () => setConflict(null),
    classSyncState,
    classRoundLocks,
    isLockedByConference,
    canRate,
    setClassSyncState,
    connectionError,
    reconnect,
    sendFocus,
    sendBlur,
    sendRating,
  };
}
