import { useCallback, useMemo, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { PupilWithData, User } from '../../types';
import { useOptionalToast } from '../../components/Toast';
import { useLiveSync, type LiveSyncEvent } from '../../hooks/useLiveSync';
import type { RefreshCoordinator, RunRefreshOptions } from '../refreshCoordinator';

function extractEventCardType(event: LiveSyncEvent): string | undefined {
  const raw = event as Record<string, unknown>;
  const direct = raw.cardType ?? raw.card_type;
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const card =
    typeof raw.card === 'object' && raw.card !== null
      ? (raw.card as Record<string, unknown>)
      : undefined;
  const nested = card?.cardType ?? card?.card_type;
  return typeof nested === 'string' && nested.length > 0 ? nested : undefined;
}

export interface UseAppLiveSyncOptions {
  selectedClassId: number | null;
  currentUser: User | null;
  loadClassData: (cid: number, options?: RunRefreshOptions) => Promise<void>;
  refreshYellowCardAlerts: () => Promise<void>;
  setPupils: Dispatch<SetStateAction<PupilWithData[]>>;
  coordinator?: RefreshCoordinator;
  /** True when the behavior (Schulalltag) view is mounted and listening to `smile:cards-updated`. */
  isBehaviorViewActive?: boolean;
}

export type TimeoutLiveSyncEventType =
  | 'TIMEOUT_ISSUED'
  | 'TIMEOUT_CHECKED_IN'
  | 'TIMEOUT_RESOLVED'
  | 'TIMEOUT_NO_SHOW'
  | 'TIMEOUT_OVERDUE'
  | 'TIMEOUT_DELETED'
  | 'TIMEOUT_ESCALATION_UPDATED';

export interface TimeoutsUpdatedEventDetail {
  eventType: TimeoutLiveSyncEventType;
  classId: number | null;
  kind?: 'timeout' | 'cooldown' | null;
  isEscalationTriggered?: boolean | null;
}

function resolveEventClassId(data: LiveSyncEvent): number | null {
  const raw = data as Record<string, unknown>;
  if (typeof raw.classId === 'number') return raw.classId;
  const incident =
    typeof raw.incident === 'object' && raw.incident !== null
      ? (raw.incident as Record<string, unknown>)
      : null;
  if (typeof incident?.classId === 'number') return incident.classId;
  if (typeof incident?.class_id === 'number') return incident.class_id;
  return null;
}

function readTimeoutUpdatedDetail(
  data: LiveSyncEvent & { type: TimeoutLiveSyncEventType },
  resolvedClassId: number | null,
): TimeoutsUpdatedEventDetail {
  const raw = data as Record<string, unknown>;
  const incident =
    typeof raw.incident === 'object' && raw.incident !== null
      ? (raw.incident as Record<string, unknown>)
      : null;
  const rawKind = raw.kind ?? incident?.kind;
  const kind = rawKind === 'timeout' || rawKind === 'cooldown' ? rawKind : undefined;
  const isEscalationTriggered =
    typeof raw.isEscalationTriggered === 'boolean' ? raw.isEscalationTriggered : undefined;

  return {
    eventType: data.type,
    classId: resolvedClassId,
    kind,
    isEscalationTriggered,
  };
}

function readTimeoutAlertPayload(data: LiveSyncEvent): {
  classId: number | null;
  sentByTeacherId: number | null;
  pupilName: string | null;
  className: string | null;
  resolutionNote: string | null;
} {
  const raw = data as Record<string, unknown>;
  const incident =
    typeof raw.incident === 'object' && raw.incident !== null
      ? (raw.incident as Record<string, unknown>)
      : null;

  const classId = resolveEventClassId(data);

  const sentByTeacherId =
    typeof raw.sentByTeacherId === 'number'
      ? raw.sentByTeacherId
      : typeof incident?.sentByTeacherId === 'number'
        ? incident.sentByTeacherId
        : typeof incident?.sent_by_teacher_id === 'number'
          ? incident.sent_by_teacher_id
          : null;

  const pupilName =
    typeof raw.pupilName === 'string' && raw.pupilName.trim() ? raw.pupilName.trim() : null;

  const className =
    typeof raw.className === 'string' && raw.className.trim() ? raw.className.trim() : null;

  const resolutionNote =
    typeof raw.resolutionNote === 'string' && raw.resolutionNote.trim()
      ? raw.resolutionNote.trim()
      : typeof incident?.resolutionNote === 'string' && incident.resolutionNote.trim()
        ? incident.resolutionNote.trim()
        : typeof incident?.resolution_note === 'string' && incident.resolution_note.trim()
          ? incident.resolution_note.trim()
          : null;

  return { classId, sentByTeacherId, pupilName, className, resolutionNote };
}

/**
 * Wires the live-sync socket to the class roster. Passthrough broadcasts reload the
 * class; rating broadcasts patch the one affected item in place.
 */
export function useAppLiveSync({
  selectedClassId,
  currentUser,
  loadClassData,
  refreshYellowCardAlerts,
  setPupils,
  coordinator,
  isBehaviorViewActive = false,
}: UseAppLiveSyncOptions) {
  const isBehaviorViewActiveRef = useRef(isBehaviorViewActive);
  isBehaviorViewActiveRef.current = isBehaviorViewActive;
  const toast = useOptionalToast();

  // Live Sync Callback
  const handleRatingUpdated = useCallback(
    (data: LiveSyncEvent) => {
      if (data.type === 'ERROR') {
        // Class access was revoked server-side (the hook already cleared the
        // room's canRate). Reload that class so the roster/403 state replaces
        // the stale writable grid instead of failing writes with a bogus error.
        if (
          data.code === 'CLASS_ACCESS_REVOKED' &&
          data.classId != null &&
          data.classId === selectedClassId
        ) {
          loadClassData(selectedClassId);
        }
        return;
      }
      if (
        data.type === 'CARD_ISSUED' ||
        data.type === 'CARDS_BULK_ISSUED' ||
        data.type === 'CARD_REVOKED' ||
        data.type === 'CARDS_BULK_REVOKED' ||
        data.type === 'CARD_NOTE_UPDATED' ||
        data.type === 'BATCH_ITEMS_UPDATED' ||
        data.type === 'BATCH_DEFAULTS_APPLIED' ||
        data.type === 'PUPIL_RANKING_SUBMITTED' ||
        data.type === 'PUPIL_RANKING_REOPENED' ||
        data.type === 'STATUS_UPDATED' ||
        data.type === 'TIMEOUT_ISSUED' ||
        data.type === 'TIMEOUT_CHECKED_IN' ||
        data.type === 'TIMEOUT_RESOLVED' ||
        data.type === 'TIMEOUT_NO_SHOW' ||
        data.type === 'TIMEOUT_OVERDUE' ||
        data.type === 'TIMEOUT_DELETED' ||
        data.type === 'TIMEOUT_ESCALATION_UPDATED' ||
        data.type === 'FINAL_RANK_CONFIRMED' ||
        data.type === 'FINAL_RANK_REVOKED' ||
        data.type === 'PUPIL_ROSTER_CHANGED'
      ) {
        // Timeout events are broadcast to both `selectedClassId` and room `999`.
        // Drop the second identical frame before scheduling any refresh.
        if (coordinator?.isDuplicateBroadcast(data)) {
          return;
        }

        const cardType = extractEventCardType(data);
        const isCardAlertEvent =
          data.type === 'CARD_ISSUED' ||
          data.type === 'CARDS_BULK_ISSUED' ||
          data.type === 'CARD_REVOKED' ||
          data.type === 'CARDS_BULK_REVOKED';
        const shouldRefreshYellowAlerts =
          isCardAlertEvent && cardType !== 'green' && cardType !== 'red' && cardType !== 'cooldown';

        // If this event is the WebSocket echo of a mutation initiated by this tab,
        // the local mutation handler already refreshes class/cards/timeouts/overview.
        if (coordinator?.consumeLocalEcho(data)) {
          if (shouldRefreshYellowAlerts) {
            void coordinator.run('yellowCardAlerts', refreshYellowCardAlerts);
          }
          return;
        }

        const isGreenCardBehaviorOnlyEvent =
          isBehaviorViewActiveRef.current &&
          cardType === 'green' &&
          (data.type === 'CARD_ISSUED' ||
            data.type === 'CARDS_BULK_ISSUED' ||
            data.type === 'CARD_NOTE_UPDATED');

        if (
          toast &&
          (data.type === 'TIMEOUT_RESOLVED' ||
            data.type === 'TIMEOUT_NO_SHOW' ||
            data.type === 'TIMEOUT_OVERDUE')
        ) {
          const alert = readTimeoutAlertPayload(data);
          const targetsCurrentTeacher =
            currentUser?.teacherId != null &&
            alert.sentByTeacherId != null &&
            alert.sentByTeacherId === currentUser.teacherId;
          const targetsActiveClass =
            selectedClassId != null && alert.classId != null && alert.classId === selectedClassId;

          if (targetsCurrentTeacher || targetsActiveClass) {
            const pupilLabel = alert.pupilName
              ? alert.className
                ? `${alert.pupilName} (Klasse ${alert.className})`
                : alert.pupilName
              : alert.className
                ? `Schüler*in (Klasse ${alert.className})`
                : 'Schüler*in';
            const noteSuffix = alert.resolutionNote ? ` Notiz: ${alert.resolutionNote}` : '';

            if (data.type === 'TIMEOUT_RESOLVED') {
              toast.success(
                `Rückkehr aus der Lernwerkstatt: ${pupilLabel} ist auf dem Rückweg in die Klasse.${noteSuffix}`,
              );
            } else if (data.type === 'TIMEOUT_NO_SHOW') {
              toast.error(
                `Nicht erschienen: ${pupilLabel} ist nicht in der Lernwerkstatt angekommen.${noteSuffix}`,
              );
            } else {
              toast.info(
                `Überfällig: ${pupilLabel} ist noch nicht in der Lernwerkstatt angekommen.`,
              );
            }
          }
        }

        const resolvedClassId = resolveEventClassId(data);

        // Only reload the visible class for its own events. Frames without a
        // resolved classId keep the conservative always-reload behaviour.
        // For remote green-card events while the behavior view is active, skip
        // `loadClassData` and let `smile:cards-updated` refresh class cards and
        // sync `greenCardCount` on `pupils`.
        if (
          !isGreenCardBehaviorOnlyEvent &&
          selectedClassId &&
          (resolvedClassId == null || resolvedClassId === selectedClassId)
        ) {
          void loadClassData(selectedClassId, { rerunIfInFlight: true });
        }
        if (shouldRefreshYellowAlerts) {
          if (coordinator) {
            void coordinator.run('yellowCardAlerts', refreshYellowCardAlerts, {
              rerunIfInFlight: true,
            });
          } else {
            void refreshYellowCardAlerts();
          }
        }
        if (
          data.type === 'CARD_ISSUED' ||
          data.type === 'CARDS_BULK_ISSUED' ||
          data.type === 'CARD_REVOKED' ||
          data.type === 'CARDS_BULK_REVOKED' ||
          data.type === 'CARD_NOTE_UPDATED'
        ) {
          window.dispatchEvent(new CustomEvent('smile:cards-updated'));
        }
        if (
          data.type === 'TIMEOUT_ISSUED' ||
          data.type === 'TIMEOUT_CHECKED_IN' ||
          data.type === 'TIMEOUT_RESOLVED' ||
          data.type === 'TIMEOUT_NO_SHOW' ||
          data.type === 'TIMEOUT_OVERDUE' ||
          data.type === 'TIMEOUT_DELETED' ||
          data.type === 'TIMEOUT_ESCALATION_UPDATED'
        ) {
          window.dispatchEvent(
            new CustomEvent<TimeoutsUpdatedEventDetail>('smile:timeouts-updated', {
              detail: readTimeoutUpdatedDetail(data, resolvedClassId),
            }),
          );
        }
        return;
      }

      // A rating frame without evaluationId/subjectCode cannot be patched
      // honestly: fabricating a shell (subject 'D', teacher 0) would invent a
      // Deutsch evaluation nobody wrote. Reload authoritatively instead.
      if (!data.evaluationId || !data.subjectCode || !data.itemKey) {
        if (selectedClassId) loadClassData(selectedClassId);
        return;
      }

      setPupils((prevPupils) =>
        prevPupils.map((p) => {
          if (p.id !== data.pupilId) return p;

          // update evaluation item
          const updatedEvals = [...p.evaluations];
          const targetIdx = updatedEvals.findIndex((e) => e.id === data.evaluationId);
          const targetEval = targetIdx >= 0 ? updatedEvals[targetIdx] : undefined;
          if (!targetEval) {
            const shell = {
              id: data.evaluationId,
              roundId: '',
              pupilId: data.pupilId,
              classId: selectedClassId || 0,
              subjectCode: data.subjectCode,
              teacherId: 0,
              items: [],
            };
            updatedEvals.push(shell as PupilWithData['evaluations'][number]);
          }

          const baseEval = targetEval ?? updatedEvals[updatedEvals.length - 1]!;
          const updatedItems = [...(baseEval.items || [])];
          const existingIdx = updatedItems.findIndex((it) => it.itemKey === data.itemKey);
          // An HTTP fallback response can arrive after a newer WebSocket event.
          // Never let the older version overwrite the newer cell.
          if (
            existingIdx >= 0 &&
            typeof updatedItems[existingIdx]?.version === 'number' &&
            typeof data.version === 'number' &&
            updatedItems[existingIdx]!.version > data.version
          ) {
            return p;
          }
          const newItem = {
            id: data.itemId || Math.random().toString(),
            evaluationId: data.evaluationId,
            criterionId: '',
            itemKey: data.itemKey,
            rating: data.rating,
            version: data.version,
            updatedAt: data.updatedAt,
          };

          if (existingIdx >= 0) {
            updatedItems[existingIdx] = newItem as any;
          } else {
            updatedItems.push(newItem as any);
          }
          // Replace the evaluation object instead of mutating the previous
          // state tree in place.
          updatedEvals[targetIdx >= 0 ? targetIdx : updatedEvals.length - 1] = {
            ...baseEval,
            items: updatedItems,
          } as PupilWithData['evaluations'][number];

          return { ...p, evaluations: updatedEvals };
        }),
      );
    },
    [
      selectedClassId,
      currentUser?.teacherId,
      toast,
      loadClassData,
      refreshYellowCardAlerts,
      coordinator,
      setPupils,
    ],
  );

  const handleReconnected = useCallback(() => {
    if (selectedClassId) {
      void loadClassData(selectedClassId, { rerunIfInFlight: true });
    }
    if (coordinator) {
      void coordinator.run('yellowCardAlerts', refreshYellowCardAlerts, { rerunIfInFlight: true });
    } else {
      void refreshYellowCardAlerts();
    }
  }, [selectedClassId, loadClassData, refreshYellowCardAlerts, coordinator]);

  const liveSyncClassIds = useMemo(() => {
    return selectedClassId ? [selectedClassId, 999] : null;
  }, [selectedClassId]);

  const {
    isConnected,
    canRate: liveCanRate,
    connectionError,
    softLocks,
    conflict,
    clearConflict,
    classRoundLocks,
    isLockedByConference: liveLockedByConference,
    reconnect,
    sendFocus,
    sendBlur,
    sendRating,
    setClassSyncState,
  } = useLiveSync(liveSyncClassIds, currentUser, handleRatingUpdated, handleReconnected);

  const isLockedByConference =
    selectedClassId != null
      ? (classRoundLocks?.get(selectedClassId) ?? false)
      : liveLockedByConference;

  return {
    isConnected,
    canRate: liveCanRate,
    connectionError,
    softLocks,
    conflict,
    clearConflict,
    classRoundLocks,
    isLockedByConference,
    reconnect,
    sendFocus,
    sendBlur,
    sendRating,
    setClassSyncState,
  };
}
