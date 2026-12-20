import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebUntisError } from './errors.js';

const mocks = vi.hoisted(() => ({
  rows: [] as Array<Record<string, any>>,
  insertedBatches: [] as Array<unknown>,
  dbCalls: 0,
  createEntry: vi.fn(async (_params: unknown) => ({ success: true })),
  getDailyTimetable: vi.fn(async () => [] as Array<Record<string, unknown>>),
  resolve: vi.fn(),
  resolveService: vi.fn(),
}));

vi.mock('./client.js', () => ({
  getWebUntisClientForUser: mocks.resolve,
  getWebUntisServiceClient: mocks.resolveService,
}));

function extractTargetRowIds(expr: unknown, knownIds: Set<string>): Set<string> {
  const matched = new Set<string>();
  const visit = (node: unknown) => {
    if (!node) return;
    if (typeof node === 'string') {
      if (knownIds.has(node)) matched.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if ('value' in obj) visit(obj.value);
      if ('queryChunks' in obj) visit(obj.queryChunks);
    }
  };
  visit(expr);
  return matched;
}

vi.mock('../../db/index.js', () => {
  const update = () => {
    let values: Record<string, unknown> = {};
    const chain: any = {
      set: (next: Record<string, unknown>) => {
        values = next;
        return chain;
      },
      where: (whereExpr: unknown) => {
        mocks.dbCalls += 1;
        const knownIds = new Set(mocks.rows.map((r) => String(r.id)));
        const targetIds = extractTargetRowIds(whereExpr, knownIds);

        let affected: Array<Record<string, any>> = [];
        if (values.status === 'processing') {
          // Batched optimistic claim with atomic attempts + 1
          affected = mocks.rows.filter(
            (row) => row.status === 'pending' && (targetIds.size === 0 || targetIds.has(String(row.id))),
          );
          for (const row of affected) {
            row.status = 'processing';
            row.attempts = typeof values.attempts === 'number' ? values.attempts : (row.attempts ?? 0) + 1;
            if (values.updatedAt !== undefined) row.updatedAt = values.updatedAt;
          }
        } else if (values.status === 'pending' && values.lastError === undefined) {
          // Abandoned processing lease reclaim
          affected = mocks.rows.filter((row) => row.status === 'processing');
          for (const row of affected) {
            row.status = 'pending';
            if (values.updatedAt !== undefined) row.updatedAt = values.updatedAt;
          }
        } else {
          // Done, retry-pending, or failed status update
          affected =
            targetIds.size > 0
              ? mocks.rows.filter((row) => targetIds.has(String(row.id)))
              : mocks.rows.slice(0, 1);
          for (const row of affected) {
            Object.assign(row, values);
          }
        }

        const result: any = Promise.resolve(undefined);
        result.returning = async () => affected;
        return result;
      },
    };
    return chain;
  };

  return {
    db: {
      select: (fields?: Record<string, unknown>) => ({
        from: () => ({
          where: (whereExpr: unknown) => {
            if (fields && 'idempotencyKey' in fields) {
              mocks.dbCalls += 1;
              const knownKeys = new Set(
                mocks.rows
                  .map((r) => r.idempotencyKey)
                  .filter((k): k is string => typeof k === 'string'),
              );
              const targetKeys = extractTargetRowIds(whereExpr, knownKeys);
              return Promise.resolve(
                mocks.rows
                  .filter(
                    (row) =>
                      typeof row.idempotencyKey === 'string' &&
                      targetKeys.has(row.idempotencyKey) &&
                      (row.status === 'done' || row.status === 'processing'),
                  )
                  .map((row) => ({ idempotencyKey: row.idempotencyKey })),
              );
            }
            return {
              orderBy: () => ({
                limit: async (limit: number) => {
                  mocks.dbCalls += 1;
                  return mocks.rows.filter((row) => row.status === 'pending').slice(0, limit);
                },
              }),
            };
          },
        }),
      }),
      delete: () => ({
        where: (whereExpr: unknown) => ({
          returning: async () => {
            mocks.dbCalls += 1;
            const knownKeys = new Set(
              mocks.rows
                .map((r) => r.idempotencyKey)
                .filter((k): k is string => typeof k === 'string'),
            );
            const targetKeys = extractTargetRowIds(whereExpr, knownKeys);
            const deleted: Array<{ idempotencyKey: string | null }> = [];
            for (let i = mocks.rows.length - 1; i >= 0; i--) {
              const row = mocks.rows[i]!;
              if (
                typeof row.idempotencyKey === 'string' &&
                targetKeys.has(row.idempotencyKey) &&
                (row.status === 'pending' || row.status === 'failed')
              ) {
                deleted.push({ idempotencyKey: row.idempotencyKey });
                mocks.rows.splice(i, 1);
              }
            }
            return deleted;
          },
        }),
      }),
      insert: () => ({
        values: (values: unknown) => {
          mocks.insertedBatches.push(values);
          return {
            onConflictDoNothing: async () => undefined,
          };
        },
      }),
      update,
    },
  };
});

import {
  cancelPendingWebUntisOutboxByKeys,
  enqueueWebUntisOutboxBatch,
  getActiveOrSentWebUntisOutboxKeys,
  processWebUntisOutbox,
} from './outbox.js';

function pendingRow(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    userId: 'user-1',
    kind: 'classreg_upsert',
    status: 'pending',
    attempts: 0,
    maxAttempts: 8,
    lastError: null,
    nextAttemptAt: new Date(2026, 10, 5, 9, 0),
    createdAt: new Date(2026, 10, 5, 9, 0),
    updatedAt: new Date(2026, 10, 5, 9, 0),
    payload: {
      pupilId: 101,
      classId: 430,
      eventKind: 'yellow',
      text: '[Gelbe Karte] Störung',
      categoryId: 2,
      date: '2026-11-05',
      time: '09:35',
    },
    ...overrides,
  };
}

describe('WebUntis outbox worker', () => {
  beforeEach(() => {
    mocks.rows.length = 0;
    mocks.insertedBatches.length = 0;
    mocks.dbCalls = 0;
    mocks.createEntry.mockReset();
    mocks.createEntry.mockResolvedValue({ success: true });
    mocks.getDailyTimetable.mockReset();
    mocks.getDailyTimetable.mockResolvedValue([]);
    mocks.resolve.mockReset();
    mocks.resolve.mockResolvedValue({
      client: { createKlassenbuchEntry: mocks.createEntry },
      account: 'personal',
    });
    mocks.resolveService.mockReset();
    mocks.resolveService.mockResolvedValue(null);
  });

  it('writes a pending entry with its frozen date and time, then marks it done', async () => {
    const row = pendingRow();
    mocks.rows.push(row);

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, succeeded: 1, retried: 0, failed: 0 });
    expect(mocks.createEntry).toHaveBeenCalledWith({
      studentId: 101,
      classId: 430,
      date: '2026-11-05',
      time: '09:35',
      categoryId: 2,
      text: '[Gelbe Karte] Störung',
    });
    expect(row.status).toBe('done');
  });

  it('keeps a retryable failure pending and backs off', async () => {
    const row = pendingRow();
    mocks.rows.push(row);
    mocks.createEntry.mockRejectedValueOnce(
      new WebUntisError('WEBUNTIS_UNAVAILABLE', 'WebUntis ist nicht erreichbar.', { retryable: true }),
    );

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, retried: 1, failed: 0 });
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.lastError).toContain('nicht erreichbar');
    expect((row.nextAttemptAt as Date).getTime()).toBeGreaterThan(
      new Date(2026, 10, 5, 9, 40).getTime(),
    );
  });

  it('retries a rejected entry instead of marking it done', async () => {
    const row = pendingRow();
    mocks.rows.push(row);
    mocks.createEntry.mockResolvedValueOnce({ success: false });

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, retried: 1, failed: 0 });
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.lastError).toContain('nicht übernommen');
  });

  it('marks a permanent failure as failed instead of retrying forever', async () => {
    const row = pendingRow();
    mocks.rows.push(row);
    mocks.createEntry.mockRejectedValueOnce(
      new WebUntisError('WEBUNTIS_PERMISSION_DENIED', 'Keine Berechtigung.'),
    );

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, retried: 0, failed: 1 });
    expect(row.status).toBe('failed');
    expect(mocks.createEntry).toHaveBeenCalledTimes(1);
  });

  it('fails an entry whose teacher has no linked account', async () => {
    const row = pendingRow();
    mocks.rows.push(row);
    mocks.resolve.mockResolvedValueOnce(null);

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ failed: 1 });
    expect(row.status).toBe('failed');
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });

  it('reclaims a processing claim abandoned by a crash or deploy', async () => {
    const row = pendingRow({ status: 'processing' });
    mocks.rows.push(row);

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, succeeded: 1 });
    expect(row.status).toBe('done');
    expect(mocks.createEntry).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed payload without calling WebUntis', async () => {
    const row = pendingRow({ payload: { pupilId: 'not-a-number' } });
    mocks.rows.push(row);

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ failed: 1 });
    expect(row.status).toBe('failed');
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });

  it('enqueues a 60-item batch in a single multi-row insert and skips empty batches', async () => {
    await enqueueWebUntisOutboxBatch([]);
    expect(mocks.insertedBatches).toHaveLength(0);

    const inputs = Array.from({ length: 60 }, (_, idx) => ({
      userId: 'user-1',
      kind: 'classreg_upsert' as const,
      idempotencyKey: `classreg:upsert:card-${idx + 1}`,
      payload: {
        pupilId: idx + 1,
        classId: 430,
        eventKind: 'yellow' as const,
        text: '[Gelbe Karte] Test',
        categoryId: 2,
        date: '2026-11-05',
        time: '09:35',
        sourceId: `card-${idx + 1}`,
      },
    }));

    await enqueueWebUntisOutboxBatch(inputs);

    expect(mocks.insertedBatches).toHaveLength(1);
    const batch = mocks.insertedBatches[0] as Array<Record<string, unknown>>;
    expect(batch).toHaveLength(60);
    expect(batch[0]).toMatchObject({
      kind: 'classreg_upsert',
      idempotencyKey: 'classreg:upsert:card-1',
      status: 'pending',
    });
    expect(batch[59]).toMatchObject({
      kind: 'classreg_upsert',
      idempotencyKey: 'classreg:upsert:card-60',
      status: 'pending',
    });
  });

  it('falls back to service account (SMILE) and resolves lessonId when allowServiceAccountFallback is set', async () => {
    mocks.resolve.mockResolvedValueOnce(null);
    mocks.resolveService.mockResolvedValueOnce({
      createKlassenbuchEntry: mocks.createEntry,
      getDailyTimetable: mocks.getDailyTimetable,
    });
    mocks.getDailyTimetable.mockResolvedValueOnce([
      { id: 898701, startTime: 840, endTime: 930, status: 'regular', teachers: [{ id: 101, name: 'OFJ' }] },
    ]);

    const row = pendingRow();
    row.payload = {
      ...row.payload,
      time: '08:50',
      teacherId: 101,
      allowServiceAccountFallback: true,
    };
    mocks.rows.push(row);

    const result = await processWebUntisOutbox({ now: new Date(2026, 10, 5, 9, 40) });

    expect(result).toMatchObject({ processed: 1, succeeded: 1 });
    expect(mocks.createEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 101,
        classId: 430,
        lessonId: 898701,
      }),
    );
  });

  it('deduplicates timetable RPCs per (client, date, classId) across personal and service rows and uses 4 DB queries on happy path', async () => {
    const personalTimetable = vi.fn(async () => [
      { id: 898701, startTime: 840, endTime: 930, status: 'regular', teachers: [{ id: 101, name: 'OFJ' }] },
    ]);
    const serviceTimetable = vi.fn(async () => [
      { id: 898702, startTime: 840, endTime: 930, status: 'regular', teachers: [{ id: 102, name: 'BER' }] },
    ]);
    const personalClient = {
      createKlassenbuchEntry: mocks.createEntry,
      getDailyTimetable: personalTimetable,
    };
    const serviceClient = {
      createKlassenbuchEntry: mocks.createEntry,
      getDailyTimetable: serviceTimetable,
    };

    mocks.resolve.mockImplementation(async (userId: string) =>
      userId === 'user-personal' ? { client: personalClient, account: 'personal' } : null,
    );
    mocks.resolveService.mockResolvedValue(serviceClient);

    for (let i = 0; i < 25; i++) {
      mocks.rows.push(
        pendingRow({
          id: `personal-${i}`,
          userId: 'user-personal',
          payload: {
            pupilId: 100 + i,
            classId: 430,
            eventKind: 'green',
            text: '[Grüne Karte] Mitarbeit',
            categoryId: 2,
            date: '2026-11-05',
            time: '08:50',
            teacherId: 101,
          },
        }),
      );
      mocks.rows.push(
        pendingRow({
          id: `service-${i}`,
          userId: 'user-fallback',
          payload: {
            pupilId: 200 + i,
            classId: 430,
            eventKind: 'yellow',
            text: '[Gelbe Karte] Störung',
            categoryId: 2,
            date: '2026-11-05',
            time: '08:50',
            teacherId: 102,
            allowServiceAccountFallback: true,
          },
        }),
      );
    }

    const result = await processWebUntisOutbox({
      limit: 50,
      now: new Date(2026, 10, 5, 9, 40),
      concurrency: 5,
    });

    expect(result).toEqual({ processed: 50, succeeded: 50, retried: 0, failed: 0 });
    expect(personalTimetable).toHaveBeenCalledTimes(1);
    expect(serviceTimetable).toHaveBeenCalledTimes(1);
    expect(mocks.createEntry).toHaveBeenCalledTimes(50);
    // 1 reclaim + 1 select + 1 batched claim + 1 batched done update = 4 DB round-trips
    expect(mocks.dbCalls).toBe(4);
    expect(mocks.rows.every((r) => r.status === 'done')).toBe(true);
  });

  it('caches a failed timetable lookup as undefined only for the current batch without blocking writes', async () => {
    const failingTimetable = vi.fn(async () => {
      throw new Error('Timetable RPC timeout');
    });
    const sharedClient = {
      createKlassenbuchEntry: mocks.createEntry,
      getDailyTimetable: failingTimetable,
    };
    mocks.resolve.mockResolvedValue({ client: sharedClient, account: 'personal' });

    for (let i = 0; i < 4; i++) {
      mocks.rows.push(
        pendingRow({
          id: `fail-tt-${i}`,
          payload: {
            pupilId: 300 + i,
            classId: 430,
            eventKind: 'yellow',
            text: '[Gelbe Karte] Test',
            categoryId: 2,
            date: '2026-11-05',
            time: '08:50',
          },
        }),
      );
    }

    const first = await processWebUntisOutbox({ limit: 10, now: new Date(2026, 10, 5, 9, 40) });
    expect(first).toEqual({ processed: 4, succeeded: 4, retried: 0, failed: 0 });
    expect(failingTimetable).toHaveBeenCalledTimes(1);
    expect(mocks.createEntry).toHaveBeenCalledTimes(4);

    // Next batch should retry getDailyTimetable instead of reusing the prior batch's cached failure
    mocks.rows.push(
      pendingRow({
        id: 'fail-tt-next-batch',
        payload: {
          pupilId: 399,
          classId: 430,
          eventKind: 'yellow',
          text: '[Gelbe Karte] Next',
          categoryId: 2,
          date: '2026-11-05',
          time: '08:50',
        },
      }),
    );
    await processWebUntisOutbox({ limit: 10, now: new Date(2026, 10, 5, 9, 41) });
    expect(failingTimetable).toHaveBeenCalledTimes(2);
  });

  it('bounds concurrent writes to the configured concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    const sharedClient = {
      createKlassenbuchEntry: vi.fn(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return { success: true };
      }),
    };
    mocks.resolve.mockResolvedValue({ client: sharedClient, account: 'personal' });

    for (let i = 0; i < 10; i++) {
      mocks.rows.push(pendingRow({ id: `conc-${i}`, payload: { ...pendingRow().payload, pupilId: 400 + i } }));
    }

    const result = await processWebUntisOutbox({
      limit: 10,
      now: new Date(2026, 10, 5, 9, 40),
      concurrency: 3,
    });

    expect(result).toEqual({ processed: 10, succeeded: 10, retried: 0, failed: 0 });
    expect(peak).toBe(3);
  });

  it('handles partial failures in a batch by marking succeeded rows done and updating retried/failed rows independently', async () => {
    const sharedClient = {
      createKlassenbuchEntry: vi.fn(async (params: { studentId: number }) => {
        if (params.studentId === 502) {
          throw new WebUntisError('WEBUNTIS_UNAVAILABLE', 'Upstream 503', { retryable: true });
        }
        if (params.studentId === 503) {
          throw new WebUntisError('WEBUNTIS_PERMISSION_DENIED', 'Forbidden');
        }
        return { success: true };
      }),
    };
    mocks.resolve.mockResolvedValue({ client: sharedClient, account: 'personal' });

    const ok1 = pendingRow({ id: 'partial-ok-1', payload: { ...pendingRow().payload, pupilId: 501 } });
    const retryRow = pendingRow({ id: 'partial-retry', payload: { ...pendingRow().payload, pupilId: 502 } });
    const failRow = pendingRow({ id: 'partial-fail', payload: { ...pendingRow().payload, pupilId: 503 } });
    const ok2 = pendingRow({ id: 'partial-ok-2', payload: { ...pendingRow().payload, pupilId: 504 } });
    mocks.rows.push(ok1, retryRow, failRow, ok2);

    const now = new Date(2026, 10, 5, 9, 40);
    const result = await processWebUntisOutbox({ limit: 10, now, concurrency: 4 });

    expect(result).toEqual({ processed: 4, succeeded: 2, retried: 1, failed: 1 });
    expect(ok1.status).toBe('done');
    expect(ok2.status).toBe('done');
    expect(retryRow.status).toBe('pending');
    expect(retryRow.attempts).toBe(1);
    expect(retryRow.lastError).toContain('Upstream 503');
    expect((retryRow.nextAttemptAt as Date).getTime()).toBeGreaterThan(now.getTime());
    expect(failRow.status).toBe('failed');
    expect(failRow.lastError).toContain('Forbidden');
  });

  it('cancels pending and failed outbox rows in a single batch query and leaves done/processing rows untouched', async () => {
    mocks.rows.push(
      pendingRow({ id: 'r-1', idempotencyKey: 'classreg:upsert:c1', status: 'pending' }),
      pendingRow({ id: 'r-2', idempotencyKey: 'classreg:upsert:c2', status: 'failed' }),
      pendingRow({ id: 'r-3', idempotencyKey: 'classreg:upsert:c3', status: 'done' }),
      pendingRow({ id: 'r-4', idempotencyKey: 'classreg:upsert:c4', status: 'processing' }),
    );

    const cancelled = await cancelPendingWebUntisOutboxByKeys([
      'classreg:upsert:c1',
      'classreg:upsert:c2',
      'classreg:upsert:c2',
      'classreg:upsert:c3',
      'classreg:upsert:c4',
      'classreg:upsert:missing',
    ]);

    expect(mocks.dbCalls).toBe(1);
    expect(cancelled).toEqual(new Set(['classreg:upsert:c1', 'classreg:upsert:c2']));
    expect(mocks.rows.map((r) => r.id)).toEqual(['r-3', 'r-4']);
  });

  it('queries done and processing outbox keys in a single batch query and skips DB when input is empty', async () => {
    const emptyCancel = await cancelPendingWebUntisOutboxByKeys([]);
    const emptyLookup = await getActiveOrSentWebUntisOutboxKeys([]);
    expect(emptyCancel.size).toBe(0);
    expect(emptyLookup.size).toBe(0);
    expect(mocks.dbCalls).toBe(0);

    mocks.rows.push(
      pendingRow({ id: 'r-1', idempotencyKey: 'classreg:upsert:c1', status: 'pending' }),
      pendingRow({ id: 'r-2', idempotencyKey: 'classreg:upsert:c2', status: 'failed' }),
      pendingRow({ id: 'r-3', idempotencyKey: 'classreg:upsert:c3', status: 'done' }),
      pendingRow({ id: 'r-4', idempotencyKey: 'classreg:upsert:c4', status: 'processing' }),
    );

    const activeOrSent = await getActiveOrSentWebUntisOutboxKeys([
      'classreg:upsert:c1',
      'classreg:upsert:c2',
      'classreg:upsert:c3',
      'classreg:upsert:c4',
      'classreg:upsert:c4',
      'classreg:upsert:missing',
    ]);

    expect(mocks.dbCalls).toBe(1);
    expect(activeOrSent).toEqual(new Set(['classreg:upsert:c3', 'classreg:upsert:c4']));
  });
});
