import { config } from '../../config.js';
import {
  cancelPendingWebUntisOutboxByKey,
  enqueueWebUntisOutbox,
  enqueueWebUntisOutboxBatch,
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
  /**
   * Natural identity of the SMILE record (card id / timeout id). Used as the
   * outbox idempotency key so a retried request cannot enqueue twice.
   */
  sourceId?: string;
}

const TITLES: Record<ClassregEventKind, string> = {
  yellow: '[Gelbe Karte]',
  red: '[Rote Karte - Rangverlust]',
  timeout: '[Time-Out]',
};

const DEFAULT_TEXT: Record<ClassregEventKind, string> = {
  yellow: '[Gelbe Karte] Disziplinarischer Vorfall',
  red: '[Rote Karte - Rangverlust] Disziplinarischer Vorfall',
  timeout: '[Time-Out] Arbeitsauftrag',
};

export function classregText(kind: ClassregEventKind, note?: string | null): string {
  const cleanNote = note?.trim();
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
      text: classregText(payload.type, payload.note),
      categoryId: 2, // 2 = "Verhalten"
      date,
      time,
      note: payload.note ?? null,
      sourceId: payload.sourceId,
    },
  };
}

function buildClassregCorrectionInput(payload: DisciplinarySyncPayload): EnqueueOutboxInput | null {
  if (!payload.teacherUserId) return null;

  const when = payload.occurredAt ?? new Date();
  const { date, time } = localDateParts(when);
  const original = classregText(payload.type, payload.note);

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
): Promise<void> {
  if (!config.webuntis.autoSyncDisciplinary) return;
  try {
    if (payload.sourceId) {
      const cancelled = await cancelPendingWebUntisOutboxByKey(
        `classreg:upsert:${payload.sourceId}`,
      );
      if (cancelled) return;
    }
    queueWebUntisClassregCorrection(payload);
  } catch (err) {
    reportEnqueueFailure(err);
  }
}
