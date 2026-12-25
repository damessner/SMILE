import { config } from '../../config.js';
import {
  cancelPendingWebUntisOutboxByKey,
  cancelPendingWebUntisOutboxByKeys,
  enqueueWebUntisOutbox,
  enqueueWebUntisOutboxBatch,
  getActiveOrSentWebUntisOutboxKeys,
  hasActiveOrSentWebUntisOutboxByKey,
  type ClassregEventKind,
  type EnqueueOutboxInput,
} from './outbox.js';

export interface DisciplinarySyncPayload {
  pupilId: number;
  classId: number;
  type: ClassregEventKind;
  note?: string | null;
  occurredAt?: Date;
  teacherUserId?: string;
  teacherId?: number | null;
  teacherShort?: string | null;
  pupilName?: string | null;
  allowServiceAccountFallback?: boolean;
  /**
   * Natural identity of the SMILE record (card id / timeout id). Used as the
   * outbox idempotency key so a retried request cannot enqueue twice.
   */
  sourceId?: string;
}

const TITLES: Record<ClassregEventKind, string> = {
  green: '[Grüne Karte]',
  yellow: '[Gelbe Karte]',
  red: '[Rote Karte - Rangverlust]',
  timeout: '[Time-Out]',
  cooldown: '[Cool-Down]',
};

const DEFAULT_TEXT: Record<ClassregEventKind, string> = {
  green: '[Grüne Karte] Lob',
  yellow: '[Gelbe Karte] Disziplinarischer Vorfall',
  red: '[Rote Karte - Rangverlust] Disziplinarischer Vorfall',
  timeout: '[Time-Out] Arbeitsauftrag',
  cooldown: '[Cool-Down] Beruhigungsphase in der Lernwerkstatt',
};

const CARD_HUMAN_LABELS: Record<ClassregEventKind, string> = {
  green: 'Grüne Karte',
  yellow: 'Gelbe Karte',
  red: 'Rote Karte',
  timeout: 'Time-Out',
  cooldown: 'Cool-Down',
};

export function classregText(
  kind: ClassregEventKind,
  note?: string | null,
  options?: { pupilName?: string | null; teacherShort?: string | null },
): string {
  const cleanNote = note?.trim();
  const pupilName = options?.pupilName?.trim();
  if (pupilName) {
    const label = CARD_HUMAN_LABELS[kind];
    const fallbackBody =
      kind === 'green'
        ? 'Lob'
        : kind === 'cooldown'
          ? 'Beruhigungsphase (Lernwerkstatt)'
          : kind === 'timeout'
            ? 'Arbeitsauftrag'
            : 'Disziplinarischer Vorfall';
    const body = cleanNote || fallbackBody;
    const teacherSuffix = options?.teacherShort?.trim() ? ` (${options.teacherShort.trim()})` : '';
    return `${pupilName}: „${label}: ${body}“${teacherSuffix}`;
  }
  return cleanNote ? `${TITLES[kind]} ${cleanNote}` : DEFAULT_TEXT[kind];
}

function localDateParts(when: Date): { date: string; time: string } {
  const y = when.getFullYear();
  const m = String(when.getMonth() + 1).padStart(2, '0');
  const d = String(when.getDate()).padStart(2, '0');
  const hh = String(when.getHours()).padStart(2, '0');
  const mm = String(when.getMinutes()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, time: `${hh}:${mm}` };
}

function reportEnqueueFailure(err: unknown): void {
  console.error(
    '[WebUntis] Klassenbucheintrag konnte nicht in die Warteschlange gestellt werden:',
    err instanceof Error ? err.message : err,
  );
}

function buildClassregUpsertInput(payload: DisciplinarySyncPayload): EnqueueOutboxInput | null {
  if (!payload.teacherUserId) return null;

  const when = payload.occurredAt ?? new Date();
  const { date, time } = localDateParts(when);

  return {
    userId: payload.teacherUserId ?? null,
    kind: 'classreg_upsert',
    idempotencyKey: payload.sourceId ? `classreg:upsert:${payload.sourceId}` : null,
    payload: {
      pupilId: payload.pupilId,
      classId: payload.classId,
      eventKind: payload.type,
      text: classregText(payload.type, payload.note, {
        pupilName: payload.pupilName,
        teacherShort: payload.teacherShort,
      }),
      categoryId: 2, // 2 = "Verhalten"
      date,
      time,
      note: payload.note ?? null,
      sourceId: payload.sourceId,
      ...(payload.pupilName ? { pupilName: payload.pupilName } : {}),
      ...(payload.teacherId != null ? { teacherId: payload.teacherId } : {}),
      ...(payload.teacherShort ? { teacherShort: payload.teacherShort } : {}),
      ...(payload.allowServiceAccountFallback ? { allowServiceAccountFallback: true } : {}),
    },
  };
}

function buildClassregCorrectionInput(payload: DisciplinarySyncPayload): EnqueueOutboxInput | null {
  if (!payload.teacherUserId) return null;

  const when = payload.occurredAt ?? new Date();
  const { date, time } = localDateParts(when);
  const original = classregText(payload.type, payload.note, {
    pupilName: payload.pupilName,
    teacherShort: payload.teacherShort,
  });

  return {
    userId: payload.teacherUserId ?? null,
    kind: 'classreg_correction',
    idempotencyKey: payload.sourceId ? `classreg:correction:${payload.sourceId}` : null,
    payload: {
      pupilId: payload.pupilId,
      classId: payload.classId,
      eventKind: payload.type,
      text: `[Korrektur] Der folgende Eintrag wurde in SMILE zurückgezogen: ${original}`,
      categoryId: 2,
      date,
      time,
      note: payload.note ?? null,
      sourceId: payload.sourceId,
      ...(payload.pupilName ? { pupilName: payload.pupilName } : {}),
      ...(payload.teacherId != null ? { teacherId: payload.teacherId } : {}),
      ...(payload.teacherShort ? { teacherShort: payload.teacherShort } : {}),
      ...(payload.allowServiceAccountFallback ? { allowServiceAccountFallback: true } : {}),
    },
  };
}

/**
 * Queue a Klassenbucheintrag mirror without blocking the caller.
 *
 * The write is persisted in `webuntis_sync_outbox` and retried by the background
 * worker. The previous `setImmediate` dispatch lost the entry on the first
 * network error and on every restart.
 */
export function queueWebUntisClassregEvent(payload: DisciplinarySyncPayload): void {
  if (!config.webuntis.autoSyncDisciplinary) return;
  const entry = buildClassregUpsertInput(payload);
  if (!entry) return;

  void enqueueWebUntisOutbox(entry).catch(reportEnqueueFailure);
}

/**
 * Batch version of {@link queueWebUntisClassregEvent} for bulk card creation.
 * Enqueues all rows in one multi-row outbox insert while keeping per-card idempotency keys.
 */
export function queueWebUntisClassregEvents(
  payloads: ReadonlyArray<DisciplinarySyncPayload>,
): void {
  if (!config.webuntis.autoSyncDisciplinary || payloads.length === 0) return;

  const entries = payloads
    .map(buildClassregUpsertInput)
    .filter((entry): entry is EnqueueOutboxInput => entry !== null);
  if (entries.length === 0) return;

  void enqueueWebUntisOutboxBatch(entries).catch(reportEnqueueFailure);
}

/**
 * Queue a correction after a card was revoked.
 *
 * WebUntis exposes no verified delete endpoint for class-register entries, so a
 * compensating entry is the honest option: it names the original entry as
 * withdrawn instead of leaving a false accusation in the official record.
 */
export function queueWebUntisClassregCorrection(payload: DisciplinarySyncPayload): void {
  if (!config.webuntis.autoSyncDisciplinary) return;
  const entry = buildClassregCorrectionInput(payload);
  if (!entry) return;

  void enqueueWebUntisOutbox(entry).catch(reportEnqueueFailure);
}

/**
 * Batch version of {@link queueWebUntisClassregCorrection} for bulk card revocation.
 * Enqueues all compensating rows in one multi-row outbox insert while keeping per-card idempotency keys.
 */
export function queueWebUntisClassregCorrections(
  payloads: ReadonlyArray<DisciplinarySyncPayload>,
): void {
  if (!config.webuntis.autoSyncDisciplinary || payloads.length === 0) return;

  const entries = payloads
    .map(buildClassregCorrectionInput)
    .filter((entry): entry is EnqueueOutboxInput => entry !== null);
  if (entries.length === 0) return;

  void enqueueWebUntisOutboxBatch(entries).catch(reportEnqueueFailure);
}

/**
 * Reconcile WebUntis after a disciplinary SMILE record (e.g. Time-Out) is deleted.
 *
 * If the original `classreg_upsert` row is still `pending` or `failed`, delete it
 * before it is sent so no spurious entry reaches WebUntis. Otherwise (already
 * `done`, currently `processing`, or absent), enqueue a `[Korrektur]` entry.
 *
 * Never rejects: any failure is logged through `reportEnqueueFailure` so local
 * deletion is never blocked.
 */
export async function reconcileWebUntisClassregDeletion(
  payload: DisciplinarySyncPayload,
  options?: { onlyIfUpsertExists?: boolean },
): Promise<void> {
  if (!config.webuntis.autoSyncDisciplinary) return;
  try {
    if (payload.sourceId) {
      const upsertKey = `classreg:upsert:${payload.sourceId}`;
      const cancelled = await cancelPendingWebUntisOutboxByKey(upsertKey);
      if (cancelled) return;
      if (
        options?.onlyIfUpsertExists &&
        typeof hasActiveOrSentWebUntisOutboxByKey === 'function'
      ) {
        const wasSentOrProcessing = await hasActiveOrSentWebUntisOutboxByKey(upsertKey);
        if (!wasSentOrProcessing) return;
      }
    }
    queueWebUntisClassregCorrection(payload);
  } catch (err) {
    reportEnqueueFailure(err);
  }
}

/**
 * Batch version of {@link reconcileWebUntisClassregDeletion} for bulk card revocation.
 *
 * Uses at most one batch `DELETE`, one batch `SELECT` (when `onlyIfUpsertExists` is
 * enabled), and one batch `INSERT` against `webuntis_sync_outbox` regardless of batch
 * size, preserving exact per-card idempotency keys and payload fields.
 *
 * Never rejects: any failure is logged through `reportEnqueueFailure` so local
 * revocation is never blocked.
 */
export async function reconcileWebUntisClassregDeletions(
  payloads: ReadonlyArray<DisciplinarySyncPayload>,
  options?: { onlyIfUpsertExists?: boolean },
): Promise<void> {
  if (!config.webuntis.autoSyncDisciplinary || payloads.length === 0) return;
  try {
    const upsertKeys: string[] = [];
    for (const payload of payloads) {
      if (payload.sourceId) {
        upsertKeys.push(`classreg:upsert:${payload.sourceId}`);
      }
    }

    const cancelledKeys =
      upsertKeys.length > 0
        ? await cancelPendingWebUntisOutboxByKeys(upsertKeys)
        : new Set<string>();

    const uncancelledPayloads = payloads.filter(
      (payload) => !payload.sourceId || !cancelledKeys.has(`classreg:upsert:${payload.sourceId}`),
    );
    if (uncancelledPayloads.length === 0) return;

    let payloadsNeedingCorrection: DisciplinarySyncPayload[] = uncancelledPayloads;
    if (
      options?.onlyIfUpsertExists &&
      typeof getActiveOrSentWebUntisOutboxKeys === 'function'
    ) {
      const remainingUpsertKeys: string[] = [];
      for (const payload of uncancelledPayloads) {
        if (payload.sourceId) {
          remainingUpsertKeys.push(`classreg:upsert:${payload.sourceId}`);
        }
      }
      const activeOrSentKeys =
        remainingUpsertKeys.length > 0
          ? await getActiveOrSentWebUntisOutboxKeys(remainingUpsertKeys)
          : new Set<string>();

      payloadsNeedingCorrection = uncancelledPayloads.filter(
        (payload) => !payload.sourceId || activeOrSentKeys.has(`classreg:upsert:${payload.sourceId}`),
      );
    }

    if (payloadsNeedingCorrection.length === 0) return;

    const entries = payloadsNeedingCorrection
      .map(buildClassregCorrectionInput)
      .filter((entry): entry is EnqueueOutboxInput => entry !== null);
    if (entries.length === 0) return;

    await enqueueWebUntisOutboxBatch(entries);
  } catch (err) {
    reportEnqueueFailure(err);
  }
}
