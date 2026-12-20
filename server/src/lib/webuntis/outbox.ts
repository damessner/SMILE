import { and, asc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { webuntisSyncOutbox } from '../../db/schema.js';
import { isRestoreInProgress } from '../restore-lock.js';
import { getWebUntisClientForUser, getWebUntisServiceClient } from './client.js';
import { WebUntisError, isWebUntisError } from './errors.js';

export type ClassregOutboxKind = 'classreg_upsert' | 'classreg_correction';
export type ClassregEventKind = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown';

/**
 * Everything needed to render the entry later.
 *
 * `date`/`time` are rendered when the entry is queued, not when the worker
 * retries. Re-rendering at retry time would move a Monday incident to
 * Wednesday if the queue were stuck for two days.
 */
export interface ClassregOutboxPayload {
  pupilId: number;
  classId: number;
  eventKind: ClassregEventKind;
  text: string;
  categoryId: number;
  /** YYYY-MM-DD (local). */
  date: string;
  /** HH:mm (local). */
  time: string;
  note?: string | null;
  sourceId?: string;
  pupilName?: string;
  teacherId?: number;
  teacherShort?: string;
  allowServiceAccountFallback?: boolean;
}

export interface EnqueueOutboxInput {
  userId?: string | null;
  kind: ClassregOutboxKind;
  payload: ClassregOutboxPayload;
  /** Optional natural key; a duplicate enqueue is ignored. */
  idempotencyKey?: string | null;
}

export async function enqueueWebUntisOutbox(input: EnqueueOutboxInput): Promise<void> {
  await db
    .insert(webuntisSyncOutbox)
    .values({
      userId: input.userId ?? null,
      kind: input.kind,
      idempotencyKey: input.idempotencyKey ?? null,
      payload: input.payload,
      status: 'pending',
      maxAttempts: config.webuntis.sync.maxAttempts,
      nextAttemptAt: new Date(),
    })
    .onConflictDoNothing();
}

export async function enqueueWebUntisOutboxBatch(
  inputs: ReadonlyArray<EnqueueOutboxInput>,
): Promise<void> {
  if (inputs.length === 0) return;
  const now = new Date();
  await db
    .insert(webuntisSyncOutbox)
    .values(
      inputs.map((input) => ({
        userId: input.userId ?? null,
        kind: input.kind,
        idempotencyKey: input.idempotencyKey ?? null,
        payload: input.payload,
        status: 'pending' as const,
        maxAttempts: config.webuntis.sync.maxAttempts,
        nextAttemptAt: now,
      })),
    )
    .onConflictDoNothing();
}

/**
 * Cancel an unsent (`pending` or `failed`) outbox row by its idempotency key.
 * Returns `true` if a row was removed before it could be sent, or `false` if
 * the row is already `done`, currently `processing`, or absent.
 */
export async function cancelPendingWebUntisOutboxByKey(idempotencyKey: string): Promise<boolean> {
  const deleted = await db
    .delete(webuntisSyncOutbox)
    .where(
      and(
        eq(webuntisSyncOutbox.idempotencyKey, idempotencyKey),
        inArray(webuntisSyncOutbox.status, ['pending', 'failed']),
      ),
    )
    .returning({ id: webuntisSyncOutbox.id });
  return deleted.length > 0;
}

/**
 * Batch version of {@link cancelPendingWebUntisOutboxByKey}.
 * Deletes all unsent (`pending` or `failed`) outbox rows matching any key in
 * `idempotencyKeys` in a single query and returns the cancelled keys.
 */
export async function cancelPendingWebUntisOutboxByKeys(
  idempotencyKeys: ReadonlyArray<string>,
): Promise<Set<string>> {
  const uniqueKeys = Array.from(new Set(idempotencyKeys));
  if (uniqueKeys.length === 0) return new Set();

  const deleted = await db
    .delete(webuntisSyncOutbox)
    .where(
      and(
        inArray(webuntisSyncOutbox.idempotencyKey, uniqueKeys),
        inArray(webuntisSyncOutbox.status, ['pending', 'failed']),
      ),
    )
    .returning({ idempotencyKey: webuntisSyncOutbox.idempotencyKey });

  const cancelled = new Set<string>();
  for (const row of deleted) {
    if (row.idempotencyKey) cancelled.add(row.idempotencyKey);
  }
  return cancelled;
}

/**
 * Returns `true` when an outbox row with `idempotencyKey` was already sent
 * (`done`) or is currently being transmitted (`processing`).
 */
export async function hasActiveOrSentWebUntisOutboxByKey(idempotencyKey: string): Promise<boolean> {
  const existing = await db
    .select({ id: webuntisSyncOutbox.id })
    .from(webuntisSyncOutbox)
    .where(
      and(
        eq(webuntisSyncOutbox.idempotencyKey, idempotencyKey),
        inArray(webuntisSyncOutbox.status, ['done', 'processing']),
      ),
    )
    .limit(1);
  return existing.length > 0;
}

/**
 * Batch version of {@link hasActiveOrSentWebUntisOutboxByKey}.
 * Returns the subset of `idempotencyKeys` whose outbox row is already `done`
 * or currently `processing` in a single query.
 */
export async function getActiveOrSentWebUntisOutboxKeys(
  idempotencyKeys: ReadonlyArray<string>,
): Promise<Set<string>> {
  const uniqueKeys = Array.from(new Set(idempotencyKeys));
  if (uniqueKeys.length === 0) return new Set();

  const existing = await db
    .select({ idempotencyKey: webuntisSyncOutbox.idempotencyKey })
    .from(webuntisSyncOutbox)
    .where(
      and(
        inArray(webuntisSyncOutbox.idempotencyKey, uniqueKeys),
        inArray(webuntisSyncOutbox.status, ['done', 'processing']),
      ),
    );

  const matched = new Set<string>();
  for (const row of existing) {
    if (row.idempotencyKey) matched.add(row.idempotencyKey);
  }
  return matched;
}

export interface OutboxProcessResult {
  processed: number;
  succeeded: number;
  retried: number;
  failed: number;
}

function backoffMs(attempts: number): number {
  const base = 15_000;
  return Math.min(base * 2 ** Math.max(attempts - 1, 0), 60 * 60 * 1000);
}

/**
 * How long a `processing` claim is trusted.
 *
 * A crash between the claim and the final status update leaves a row in
 * `processing` forever. The next pass reclaims rows whose claim is older than
 * this. A claim is normally held for a few seconds (the outbound timeout), so
 * five minutes is far beyond any legitimate hold.
 */
const PROCESSING_LEASE_MS = 5 * 60 * 1000;

function asDateString(payload: ClassregOutboxPayload): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(payload.date) ? payload.date : null;
}

interface OutboxTimetableLesson {
  id: number;
  startTime: number;
  endTime: number;
  status?: string;
  teachers?: Array<{ id: number; name: string }>;
}

interface OutboxTimetableClient {
  getDailyTimetable?: (
    targetDate: string,
    classId?: number,
  ) => Promise<OutboxTimetableLesson[]>;
}

type BatchTimetableCache = Map<object, Map<string, Promise<OutboxTimetableLesson[] | null>>>;

function getCachedDailyTimetable(
  client: OutboxTimetableClient,
  date: string,
  classId: number,
  timetableCache?: BatchTimetableCache,
): Promise<OutboxTimetableLesson[] | null> {
  const getDailyTimetable = client.getDailyTimetable;
  if (typeof getDailyTimetable !== 'function') {
    return Promise.resolve(null);
  }
  const fetchLessons = () =>
    Promise.resolve()
      .then(() => getDailyTimetable.call(client, date, classId))
      .catch(() => null);

  if (!timetableCache) {
    return fetchLessons();
  }

  let clientCache = timetableCache.get(client);
  if (!clientCache) {
    clientCache = new Map();
    timetableCache.set(client, clientCache);
  }

  const key = `${date}:${classId}`;
  const existing = clientCache.get(key);
  if (existing) return existing;

  const pending = fetchLessons();
  clientCache.set(key, pending);
  return pending;
}

async function resolveLessonIdForOutbox(
  client: OutboxTimetableClient,
  date: string,
  time: string,
  classId: number,
  teacherId?: number,
  timetableCache?: BatchTimetableCache,
): Promise<number | undefined> {
  if (typeof client.getDailyTimetable !== 'function') return undefined;
  const timeInt = Number(time.replace(':', ''));
  if (!Number.isFinite(timeInt)) return undefined;
  const lessons = await getCachedDailyTimetable(client, date, classId, timetableCache);
  if (!lessons || lessons.length === 0) return undefined;
  const matching = lessons.filter(
    (lesson) =>
      lesson.status !== 'cancelled' &&
      lesson.startTime <= timeInt &&
      lesson.endTime >= timeInt,
  );
  if (matching.length === 0) return undefined;
  if (teacherId != null) {
    const own = matching.find((lesson) =>
      lesson.teachers?.some((teacher) => teacher.id === teacherId),
    );
    if (own) return own.id;
  }
  return matching[0]?.id;
}

async function processItem(
  row: typeof webuntisSyncOutbox.$inferSelect,
  timetableCache: BatchTimetableCache,
): Promise<void> {
  const payload = row.payload as ClassregOutboxPayload | null;
  if (!payload || typeof payload.pupilId !== 'number' || typeof payload.classId !== 'number') {
    throw new WebUntisError('WEBUNTIS_INVALID_REQUEST', 'Ungültiger Outbox-Eintrag (Payload).');
  }
  const date = asDateString(payload);
  if (!date || !/^\d{2}:\d{2}$/.test(payload.time)) {
    throw new WebUntisError('WEBUNTIS_INVALID_REQUEST', 'Ungültiges Datum oder Ungültige Uhrzeit im Outbox-Eintrag.');
  }

  // Prefer the issuing teacher's personal WebUntis account; opted-in card
  // mirrors explicitly allow falling back to the SMILE monitor account so
  // teachers without personal WebUntis credentials still get entries recorded.
  const personal = await getWebUntisClientForUser(row.userId);
  const serviceClient =
    !personal &&
    payload.allowServiceAccountFallback &&
    typeof getWebUntisServiceClient === 'function'
      ? await getWebUntisServiceClient()
      : null;
  const resolved = personal ?? (serviceClient ? { client: serviceClient, account: 'service' as const } : null);
  if (!resolved) {
    throw new WebUntisError(
      'WEBUNTIS_NOT_CONNECTED',
      'Die Lehrkraft hat kein persönliches WebUntis-Konto (mehr) verknüpft.',
    );
  }

  const lessonId = await resolveLessonIdForOutbox(
    resolved.client,
    date,
    payload.time,
    payload.classId,
    payload.teacherId,
    timetableCache,
  );

  const result = await resolved.client.createKlassenbuchEntry({
    studentId: payload.pupilId,
    classId: payload.classId,
    date,
    time: payload.time,
    categoryId: payload.categoryId,
    text: payload.text,
    ...(lessonId !== undefined ? { lessonId } : {}),
  });

  // The client reports a rejected form/login page as `{ success: false }`
  // rather than throwing. Treating that as done would drop an official entry
  // while the outbox claims it was mirrored.
  if (!result.success) {
    throw new WebUntisError(
      'WEBUNTIS_UNAVAILABLE',
      'WebUntis hat den Klassenbucheintrag nicht übernommen.',
      { retryable: true },
    );
  }
}

/**
 * Claim and process a batch of due outbox rows.
 *
 * Claiming is optimistic (`status = 'pending'` in the UPDATE predicate), so two
 * workers cannot both write the same entry. A lost race simply skips the row.
 */
export async function processWebUntisOutbox(
  options: { limit?: number; now?: Date; userId?: string; concurrency?: number; ids?: string[] } = {},
): Promise<OutboxProcessResult> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 100);
  const rawConcurrency = options.concurrency ?? config.webuntis.sync.concurrency;
  const concurrency = Math.min(Math.max(Math.trunc(rawConcurrency) || 1, 1), 20);
  const result: OutboxProcessResult = { processed: 0, succeeded: 0, retried: 0, failed: 0 };

  // Recover claims left behind by a crash or deploy between claim and status
  // update. Without this a row would stay in `processing` forever and the
  // official record would silently miss the entry.
  await db
    .update(webuntisSyncOutbox)
    .set({ status: 'pending', updatedAt: now })
    .where(
      and(
        eq(webuntisSyncOutbox.status, 'processing'),
        lt(webuntisSyncOutbox.updatedAt, new Date(now.getTime() - PROCESSING_LEASE_MS)),
      ),
    );

  const candidates = await db
    .select()
    .from(webuntisSyncOutbox)
    .where(
      and(
        eq(webuntisSyncOutbox.status, 'pending'),
        lte(webuntisSyncOutbox.nextAttemptAt, now),
        // The caller-scoped retry path passes its user id so a user's manual
        // retry can never write to WebUntis under other users' accounts. The
        // background worker omits it and intentionally processes the whole queue.
        ...(options.userId ? [eq(webuntisSyncOutbox.userId, options.userId)] : []),
        ...(options.ids && options.ids.length > 0 ? [inArray(webuntisSyncOutbox.id, options.ids)] : []),
      ),
    )
    .orderBy(asc(webuntisSyncOutbox.createdAt))
    .limit(limit);

  if (candidates.length === 0) return result;

  const candidateIds = candidates.map((row) => row.id);
  const claimed = await db
    .update(webuntisSyncOutbox)
    .set({
      status: 'processing',
      attempts: sql`${webuntisSyncOutbox.attempts} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        inArray(webuntisSyncOutbox.id, candidateIds),
        eq(webuntisSyncOutbox.status, 'pending'),
      ),
    )
    .returning();

  if (claimed.length === 0) return result;

  result.processed = claimed.length;

  const timetableCache: BatchTimetableCache = new Map();
  const succeededIds: string[] = [];
  const failureUpdates: Array<{
    id: string;
    canRetry: boolean;
    lastError: string;
    nextAttemptAt: Date;
  }> = [];

  let nextIndex = 0;
  const workerCount = Math.min(concurrency, claimed.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < claimed.length) {
        const row = claimed[nextIndex++];
        if (!row) continue;
        try {
          await processItem(row, timetableCache);
          succeededIds.push(row.id);
        } catch (err) {
          const retryable = isWebUntisError(err) ? err.retryable : false;
          const ageMs = now.getTime() - row.createdAt.getTime();
          const canRetry =
            retryable &&
            row.attempts < row.maxAttempts &&
            ageMs < config.webuntis.sync.maxAgeMs;

          const message = err instanceof Error ? err.message : String(err);
          failureUpdates.push({
            id: row.id,
            canRetry,
            lastError: message.slice(0, 1000),
            nextAttemptAt: canRetry ? new Date(now.getTime() + backoffMs(row.attempts)) : now,
          });
        }
      }
    }),
  );

  const completedAt = new Date();
  if (succeededIds.length > 0) {
    await db
      .update(webuntisSyncOutbox)
      .set({ status: 'done', lastError: null, updatedAt: completedAt })
      .where(inArray(webuntisSyncOutbox.id, succeededIds));
    result.succeeded = succeededIds.length;
  }

  if (failureUpdates.length > 0) {
    await Promise.all(
      failureUpdates.map((failure) =>
        db
          .update(webuntisSyncOutbox)
          .set({
            status: failure.canRetry ? 'pending' : 'failed',
            lastError: failure.lastError,
            nextAttemptAt: failure.nextAttemptAt,
            updatedAt: completedAt,
          })
          .where(eq(webuntisSyncOutbox.id, failure.id)),
      ),
    );
    for (const failure of failureUpdates) {
      if (failure.canRetry) result.retried += 1;
      else result.failed += 1;
    }
  }

  return result;
}

/**
 * Start the background retry loop. Returns a stop function.
 *
 * `unref()` keeps the interval from holding the process open during shutdown.
 */
export function registerWebUntisOutboxWorker(options: {
  intervalMs?: number;
  onError?: (err: unknown) => void;
} = {}): () => void {
  const intervalMs = options.intervalMs ?? config.webuntis.sync.intervalMs;
  let stopped = false;
  let running = false;

  const run = async () => {
    if (stopped || running) return;
    // The restore gate only covers HTTP requests and WebSocket frames. This timer writes
    // webuntis_sync_outbox rows, so without its own check it committed progress into the
    // database that was being replaced or rolled back.
    if (isRestoreInProgress()) return;
    running = true;
    try {
      await processWebUntisOutbox();
    } catch (err) {
      options.onError?.(err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void run();
  }, intervalMs);
  timer.unref?.();
  void run();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
