import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WebUntisError } from './errors.js';

const mocks = vi.hoisted(() => ({
  rows: [] as Array<Record<string, any>>,
  insertedBatches: [] as Array<unknown>,
  dbCalls: 0,
  failureUpdateCalls: 0,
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

function collectSqlParams(node: unknown): unknown[] {
  if (node === null || node === undefined) return [];
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean' || node instanceof Date) {
    return [node];
  }
  if (Array.isArray(node)) {
    return node.flatMap(collectSqlParams);
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj.queryChunks)) {
      return collectSqlParams(obj.queryChunks);
    }
    if ('encoder' in obj && 'value' in obj) {
      return [obj.value];
    }
  }
  return [];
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
          if (values.status !== 'done') {
            mocks.failureUpdateCalls += 1;
          }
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

  const execute = async (query: unknown) => {
    mocks.dbCalls += 1;
    mocks.failureUpdateCalls += 1;
    const params = collectSqlParams(query);
    const updatedAtIso = params[0];
    const updatedAt = typeof updatedAtIso === 'string' ? new Date(updatedAtIso) : updatedAtIso;
    const rowsById = new Map(mocks.rows.map((r) => [String(r.id), r]));
    for (let i = 1; i + 3 < params.length; i += 4) {
      const id = String(params[i]);
      const status = params[i + 1];
      const lastError = params[i + 2];
      const nextAttemptAtRaw = params[i + 3];
      const row = rowsById.get(id);
      if (row) {
        row.status = status;
        row.lastError = lastError;
        row.nextAttemptAt =
          typeof nextAttemptAtRaw === 'string' ? new Date(nextAttemptAtRaw) : nextAttemptAtRaw;
        row.updatedAt = updatedAt;
      }
    }
    return { rows: [] };
  };

  return {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => ({
              limit: async (limit: number) => {
                mocks.dbCalls += 1;
                return mocks.rows.filter((row) => row.status === 'pending').slice(0, limit);
              },
            }),
          }),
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
      execute,
    },
  };
});

import { enqueueWebUntisOutboxBatch, processWebUntisOutbox } from './outbox.js';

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
    mocks.failureUpdateCalls = 0;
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

  it('persists a multi-row failure batch in a single database update call', async () => {
    const longError = `Upstream error '; DROP TABLE webuntis_sync_outbox; -- ${'x'.repeat(1200)}`;
    const sharedClient = {
      createKlassenbuchEntry: vi.fn(async (params: { studentId: number }) => {
        if (params.studentId % 2 === 0) {
          throw new WebUntisError('WEBUNTIS_UNAVAILABLE', `Retryable #${params.studentId}: ${longError}`, {
            retryable: true,
          });
        }
        throw new WebUntisError(
          'WEBUNTIS_PERMISSION_DENIED',
          `Permanent #${params.studentId}: O'Brien "denied"`,
        );
      }),
    };
    mocks.resolve.mockResolvedValue({ client: sharedClient, account: 'personal' });

    for (let i = 0; i < 50; i++) {
      mocks.rows.push(
        pendingRow({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          payload: { ...pendingRow().payload, pupilId: 600 + i },
        }),
      );
    }

    const now = new Date(2026, 10, 5, 9, 40);
    const result = await processWebUntisOutbox({ limit: 50, now, concurrency: 5 });

    expect(result).toEqual({ processed: 50, succeeded: 0, retried: 25, failed: 25 });
    // 1 reclaim + 1 select + 1 batched claim + 1 batched failure update = 4 DB round-trips
    expect(mocks.failureUpdateCalls).toBe(1);
    expect(mocks.dbCalls).toBe(4);

    const sharedUpdatedAt = mocks.rows[0]!.updatedAt as Date;
    expect(sharedUpdatedAt).toBeInstanceOf(Date);

    for (let i = 0; i < 50; i++) {
      const row = mocks.rows[i]!;
      expect(row.attempts).toBe(1);
      expect((row.updatedAt as Date).getTime()).toBe(sharedUpdatedAt.getTime());
      if ((600 + i) % 2 === 0) {
        expect(row.status).toBe('pending');
        expect(row.lastError).toHaveLength(1000);
        expect(row.lastError).toContain(`Retryable #${600 + i}:`);
        expect((row.nextAttemptAt as Date).getTime()).toBeGreaterThan(now.getTime());
      } else {
        expect(row.status).toBe('failed');
        expect(row.lastError).toBe(`Permanent #${600 + i}: O'Brien "denied"`);
        expect((row.nextAttemptAt as Date).getTime()).toBe(now.getTime());
      }
    }
  });
});
