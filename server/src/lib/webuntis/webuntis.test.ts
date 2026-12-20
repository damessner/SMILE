import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { config } from '../../config.js';
import {
  WebUntisClient,
  normalizeWebUntisHost,
  parseDateOnly,
  toUntisDateInt,
  classifyDutySlot,
  isMiddleManagement,
} from './client.js';
import {
  classregText,
  queueWebUntisClassregCorrection,
  queueWebUntisClassregCorrections,
  queueWebUntisClassregEvent,
  queueWebUntisClassregEvents,
  reconcileWebUntisClassregDeletion,
  reconcileWebUntisClassregDeletions,
} from './sync.js';
import { isWebUntisError } from './errors.js';

const {
  enqueued,
  enqueuedBatches,
  cancelPendingMock,
  cancelPendingBatchMock,
  hasActiveOrSentMock,
  getActiveOrSentBatchMock,
  enqueueBatchMock,
} = vi.hoisted(() => ({
  enqueued: [] as Array<Record<string, unknown>>,
  enqueuedBatches: [] as Array<Array<Record<string, unknown>>>,
  cancelPendingMock: vi.fn(async (_key: string) => false),
  cancelPendingBatchMock: vi.fn(async (_keys: ReadonlyArray<string>) => new Set<string>()),
  hasActiveOrSentMock: vi.fn(async (_key: string) => false),
  getActiveOrSentBatchMock: vi.fn(async (_keys: ReadonlyArray<string>) => new Set<string>()),
  enqueueBatchMock: vi.fn(async (inputs: Array<Record<string, unknown>>) => {
    return inputs;
  }),
}));

vi.mock('./outbox.js', () => ({
  enqueueWebUntisOutbox: vi.fn(async (input: Record<string, unknown>) => {
    enqueued.push(input);
  }),
  enqueueWebUntisOutboxBatch: vi.fn(async (inputs: Array<Record<string, unknown>>) => {
    enqueuedBatches.push(inputs);
    await enqueueBatchMock(inputs);
  }),
  cancelPendingWebUntisOutboxByKey: cancelPendingMock,
  cancelPendingWebUntisOutboxByKeys: cancelPendingBatchMock,
  hasActiveOrSentWebUntisOutboxByKey: hasActiveOrSentMock,
  getActiveOrSentWebUntisOutboxKeys: getActiveOrSentBatchMock,
}));

describe('WebUntis client configuration', () => {
  it('defaults to production and can be switched for the connect wizard', () => {
    const client = new WebUntisClient();
    expect(client.getEnvironment()).toBe('production');
    expect(client.getConfig().server).toBe('ms-telfs.webuntis.com');
    expect(client.getConfig().school).toBe('ms-telfs');

    client.setEnvironment('playground');
    expect(client.getEnvironment()).toBe('playground');
    expect(client.getConfig().server).toBe('playground.webuntis.com');
    expect(client.getConfig().school).toBe('PG6ef0f7d3-abdf-49b5-ab74-044ef932d877');

    client.setEnvironment('production');
    expect(client.getEnvironment()).toBe('production');
  });

  it('never substitutes the service password for a personal account', () => {
    const personal = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
    });
    expect(personal.getConfig().password).toBe('');
    expect(personal.getConfig().serviceAccount).toBe(false);
  });

  it('gives the shared service client the configured credentials', () => {
    const originalPassword = config.webuntis.password;
    try {
      (config.webuntis as { password: string }).password = 'service-secret';
      const service = new WebUntisClient({ serviceAccount: true });
      const cfg = service.getConfig();
      expect(cfg.password).toBe('service-secret');
      expect(cfg.user).toBe(config.webuntis.user);
      expect(cfg.serviceAccount).toBe(true);
    } finally {
      (config.webuntis as { password: string }).password = originalPassword;
    }
  });
});

describe('WebUntis date handling', () => {
  it('parses a date-only value at local noon to avoid UTC off-by-one', () => {
    const parsed = parseDateOnly('2026-11-05');
    expect(parsed).not.toBeNull();
    expect(parsed!.getFullYear()).toBe(2026);
    expect(parsed!.getMonth()).toBe(10);
    expect(parsed!.getDate()).toBe(5);
    expect(parsed!.getHours()).toBe(12);
  });

  it('rejects impossible calendar dates', () => {
    expect(parseDateOnly('2026-02-30')).toBeNull();
    expect(parseDateOnly('05.11.2026')).toBeNull();
  });

  it('converts date-only strings without a timezone round-trip', () => {
    expect(toUntisDateInt('2026-11-05')).toBe(20261105);
    expect(toUntisDateInt('20261105')).toBe(20261105);
  });

  it('throws instead of sending NaN to WebUntis', () => {
    expect(() => toUntisDateInt('not-a-date')).toThrow(RangeError);
  });
});

describe('WebUntis middle management slot filtering', () => {
  it('identifies MM / Mittleres Management slots to exclude from timetable', () => {
    expect(isMiddleManagement({ subjects: [{ id: 61, name: 'MM' }] })).toBe(true);
    expect(isMiddleManagement({ subjects: [{ id: 61, name: 'Mittleres Management' }] })).toBe(true);
    expect(isMiddleManagement({ activityType: 'MM' })).toBe(true);
    expect(isMiddleManagement({ sg: 'MM' })).toBe(true);
    expect(isMiddleManagement({ subjects: [{ id: 1, name: 'D' }] })).toBe(false);
  });
});

describe('WebUntis duty / supervision slot classification', () => {
  it('classifies Mittagsbetreuung as lunch duty', () => {
    expect(classifyDutySlot({ subjects: [{ id: 61, name: 'Mittagsbetreuung' }] })).toEqual({
      isDuty: true,
      dutyType: 'lunch',
    });
  });

  it('classifies SPR / Sprechstunde as office hour duty', () => {
    expect(classifyDutySlot({ subjects: [{ id: 70, name: 'SPR' }] })).toEqual({
      isDuty: true,
      dutyType: 'office_hour',
    });
    expect(classifyDutySlot({ lstype: 'oh' })).toEqual({
      isDuty: true,
      dutyType: 'office_hour',
    });
  });

  it('classifies Pausenaufsicht / Bereitschaft as supervision duty', () => {
    expect(classifyDutySlot({ lstype: 'bs' })).toEqual({
      isDuty: true,
      dutyType: 'supervision',
    });
    expect(classifyDutySlot({ subjects: [{ id: 0, name: 'Aufsicht' }] })).toEqual({
      isDuty: true,
      dutyType: 'supervision',
    });
  });

  it('does not classify regular teaching subjects as duty', () => {
    expect(classifyDutySlot({ subjects: [{ id: 1, name: 'D' }] })).toEqual({ isDuty: false });
    expect(classifyDutySlot({ subjects: [{ id: 2, name: 'M' }] })).toEqual({ isDuty: false });
    expect(classifyDutySlot({ subjects: [{ id: 3, name: 'E' }] })).toEqual({ isDuty: false });
    expect(classifyDutySlot({ subjects: [{ id: 4, name: 'BSP' }] })).toEqual({ isDuty: false });
  });
});

describe('WebUntis host allowlist', () => {
  it('accepts a configured WebUntis host', () => {
    expect(normalizeWebUntisHost('https://ms-telfs.webuntis.com/')).toBe('ms-telfs.webuntis.com');
    expect(normalizeWebUntisHost('playground.webuntis.com')).toBe('playground.webuntis.com');
  });

  it('rejects an arbitrary host used as an SSRF probe', () => {
    try {
      normalizeWebUntisHost('169.254.169.254');
      throw new Error('expected normalizeWebUntisHost to throw');
    } catch (err) {
      expect(isWebUntisError(err)).toBe(true);
      if (isWebUntisError(err)) expect(err.code).toBe('WEBUNTIS_HOST_NOT_ALLOWED');
    }
  });
});

describe('WebUntis class-register mirror', () => {
  beforeEach(() => {
    enqueued.length = 0;
    enqueuedBatches.length = 0;
    cancelPendingMock.mockReset();
    cancelPendingMock.mockResolvedValue(false);
    cancelPendingBatchMock.mockReset();
    cancelPendingBatchMock.mockResolvedValue(new Set<string>());
    hasActiveOrSentMock.mockReset();
    hasActiveOrSentMock.mockResolvedValue(false);
    getActiveOrSentBatchMock.mockReset();
    getActiveOrSentBatchMock.mockResolvedValue(new Set<string>());
    enqueueBatchMock.mockReset();
    enqueueBatchMock.mockImplementation(async (inputs) => inputs);
  });

  it('renders the same text for cards and time-outs', () => {
    expect(classregText('yellow', 'Störung')).toBe('[Gelbe Karte] Störung');
    expect(classregText('red', null)).toBe('[Rote Karte - Rangverlust] Disziplinarischer Vorfall');
    expect(classregText('timeout', 'Arbeitsblatt')).toBe('[Time-Out] Arbeitsblatt');
    expect(
      classregText('green', 'Tolle Gruppenarbeit', { pupilName: 'Max Mustermann', teacherShort: 'OFJ' }),
    ).toBe('Max Mustermann: „Grüne Karte: Tolle Gruppenarbeit“ (OFJ)');
    expect(
      classregText('timeout', 'Arbeitsblatt S. 12', { pupilName: 'Max Mustermann', teacherShort: 'OFJ' }),
    ).toBe('Max Mustermann: „Time-Out: Arbeitsblatt S. 12“ (OFJ)');
    expect(
      classregText('cooldown', null, { pupilName: 'Max Mustermann', teacherShort: 'OFJ' }),
    ).toBe('Max Mustermann: „Cool-Down: Beruhigungsphase (Lernwerkstatt)“ (OFJ)');
  });

  it('enqueues a durable upsert with a stable idempotency key', async () => {
    queueWebUntisClassregEvent({
      pupilId: 101,
      classId: 430,
      type: 'yellow',
      note: 'Störung des Unterrichts',
      occurredAt: new Date(2026, 10, 5, 9, 35),
      teacherUserId: 'user-1',
      sourceId: 'card-1',
    });
    await Promise.resolve();

    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      userId: 'user-1',
      kind: 'classreg_upsert',
      idempotencyKey: 'classreg:upsert:card-1',
      payload: {
        pupilId: 101,
        classId: 430,
        eventKind: 'yellow',
        date: '2026-11-05',
        time: '09:35',
        categoryId: 2,
      },
    });
  });

  it('enqueues a compensating entry when a card is revoked', async () => {
    queueWebUntisClassregCorrection({
      pupilId: 101,
      classId: 430,
      type: 'red',
      note: 'Tätlicher Übergriff',
      teacherUserId: 'user-1',
      sourceId: 'card-1',
    });
    await Promise.resolve();

    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      kind: 'classreg_correction',
      idempotencyKey: 'classreg:correction:card-1',
    });
    const payload = enqueued[0]!.payload as { text: string };
    expect(payload.text).toContain('[Korrektur]');
    expect(payload.text).toContain('[Rote Karte - Rangverlust]');
  });

  it('enqueues 60 bulk classreg upserts in a single batched write with per-card idempotency keys', async () => {
    const payloads = Array.from({ length: 60 }, (_, idx) => ({
      pupilId: idx + 1,
      classId: 430,
      type: 'yellow' as const,
      note: 'Sammelvergabe',
      occurredAt: new Date(2026, 10, 5, 9, 35),
      teacherUserId: 'user-1',
      sourceId: `bulk-card-${idx + 1}`,
    }));

    queueWebUntisClassregEvents(payloads);
    await Promise.resolve();

    expect(enqueued).toHaveLength(0);
    expect(enqueuedBatches).toHaveLength(1);
    expect(enqueuedBatches[0]).toHaveLength(60);
    expect(enqueuedBatches[0]![0]).toMatchObject({
      kind: 'classreg_upsert',
      idempotencyKey: 'classreg:upsert:bulk-card-1',
    });
    expect(enqueuedBatches[0]![59]).toMatchObject({
      kind: 'classreg_upsert',
      idempotencyKey: 'classreg:upsert:bulk-card-60',
    });
  });

  it('enqueues 60 bulk classreg corrections in a single batched write with per-card idempotency keys', async () => {
    const payloads = Array.from({ length: 60 }, (_, idx) => ({
      pupilId: idx + 1,
      classId: 430,
      type: (idx % 2 === 0 ? 'yellow' : 'red') as 'yellow' | 'red',
      note: 'Widerruf',
      occurredAt: new Date(2026, 10, 5, 9, 35),
      teacherUserId: 'user-1',
      sourceId: `revoke-card-${idx + 1}`,
    }));

    queueWebUntisClassregCorrections(payloads);
    await Promise.resolve();

    expect(enqueued).toHaveLength(0);
    expect(enqueuedBatches).toHaveLength(1);
    expect(enqueuedBatches[0]).toHaveLength(60);
    expect(enqueuedBatches[0]![0]).toMatchObject({
      kind: 'classreg_correction',
      idempotencyKey: 'classreg:correction:revoke-card-1',
    });
    expect(enqueuedBatches[0]![59]).toMatchObject({
      kind: 'classreg_correction',
      idempotencyKey: 'classreg:correction:revoke-card-60',
    });
  });

  it('reconciles a deleted Time-Out by cancelling pending upsert without queuing correction', async () => {
    cancelPendingMock.mockResolvedValueOnce(true);
    await reconcileWebUntisClassregDeletion({
      pupilId: 101,
      classId: 430,
      type: 'timeout',
      note: 'Arbeitsblatt',
      teacherUserId: 'user-1',
      sourceId: 'timeout-1',
    });

    expect(cancelPendingMock).toHaveBeenCalledWith('classreg:upsert:timeout-1');
    expect(enqueued).toHaveLength(0);
  });

  it('reconciles a deleted Time-Out by queuing [Korrektur] when upsert was already sent', async () => {
    cancelPendingMock.mockResolvedValueOnce(false);
    await reconcileWebUntisClassregDeletion({
      pupilId: 101,
      classId: 430,
      type: 'timeout',
      note: 'Arbeitsblatt',
      teacherUserId: 'user-1',
      sourceId: 'timeout-2',
    });
    await Promise.resolve();

    expect(cancelPendingMock).toHaveBeenCalledWith('classreg:upsert:timeout-2');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      kind: 'classreg_correction',
      idempotencyKey: 'classreg:correction:timeout-2',
      payload: {
        text: '[Korrektur] Der folgende Eintrag wurde in SMILE zurückgezogen: [Time-Out] Arbeitsblatt',
      },
    });
  });

  it('reconciles a 60-card pending batch in 1 batch DELETE with 0 SELECTs and 0 INSERTs', async () => {
    const payloads = Array.from({ length: 60 }, (_, idx) => ({
      pupilId: idx + 1,
      classId: 430,
      type: 'yellow' as const,
      note: 'Sammelvergabe',
      occurredAt: new Date(2026, 10, 5, 9, 35),
      teacherUserId: 'user-1',
      teacherShort: 'MUE',
      allowServiceAccountFallback: true,
      sourceId: `pending-card-${idx + 1}`,
    }));
    cancelPendingBatchMock.mockResolvedValueOnce(
      new Set(payloads.map((p) => `classreg:upsert:${p.sourceId}`)),
    );

    await reconcileWebUntisClassregDeletions(payloads, { onlyIfUpsertExists: true });

    expect(cancelPendingBatchMock).toHaveBeenCalledTimes(1);
    expect(getActiveOrSentBatchMock).not.toHaveBeenCalled();
    expect(enqueuedBatches).toHaveLength(0);
    expect(cancelPendingMock).not.toHaveBeenCalled();
    expect(hasActiveOrSentMock).not.toHaveBeenCalled();
    expect(enqueued).toHaveLength(0);
  });

  it('produces identical cancellations and [Korrektur] rows to single-card reconciliation for a mixed batch', async () => {
    const occurredAt = new Date(2026, 10, 5, 9, 35);
    const statuses = new Map<string, 'pending' | 'failed' | 'done' | 'processing'>([
      ['classreg:upsert:card-pending', 'pending'],
      ['classreg:upsert:card-failed', 'failed'],
      ['classreg:upsert:card-done', 'done'],
      ['classreg:upsert:card-processing', 'processing'],
    ]);
    const payloads = [
      { pupilId: 1, classId: 430, type: 'green' as const, note: 'Lob', occurredAt, teacherUserId: 'u1', teacherShort: 'MUE', allowServiceAccountFallback: true, sourceId: 'card-pending' },
      { pupilId: 2, classId: 430, type: 'yellow' as const, note: 'Unruhe', occurredAt, teacherUserId: 'u1', teacherShort: 'MUE', allowServiceAccountFallback: true, sourceId: 'card-failed' },
      { pupilId: 3, classId: 430, type: 'yellow' as const, note: 'Störung', occurredAt, teacherUserId: 'u1', teacherShort: 'MUE', allowServiceAccountFallback: true, sourceId: 'card-done' },
      { pupilId: 4, classId: 430, type: 'red' as const, note: 'Vorfall', occurredAt, teacherUserId: 'u1', teacherShort: 'MUE', allowServiceAccountFallback: true, sourceId: 'card-processing' },
      { pupilId: 5, classId: 430, type: 'green' as const, note: 'Nie gesynct', occurredAt, teacherUserId: 'u1', teacherShort: 'MUE', allowServiceAccountFallback: true, sourceId: 'card-unsynced' },
    ];

    // Single-card baseline
    const singleCancelled = new Set<string>();
    cancelPendingMock.mockImplementation(async (key: string) => {
      const st = statuses.get(key);
      if (st === 'pending' || st === 'failed') {
        singleCancelled.add(key);
        return true;
      }
      return false;
    });
    hasActiveOrSentMock.mockImplementation(async (key: string) => {
      const st = statuses.get(key);
      return st === 'done' || st === 'processing';
    });

    for (const payload of payloads) {
      await reconcileWebUntisClassregDeletion(payload, { onlyIfUpsertExists: true });
    }
    await Promise.resolve();
    const singleCorrections = [...enqueued];

    // Batched path
    enqueued.length = 0;
    enqueuedBatches.length = 0;
    const batchCancelled = new Set<string>();
    cancelPendingBatchMock.mockImplementation(async (keys: ReadonlyArray<string>) => {
      const out = new Set<string>();
      for (const key of keys) {
        const st = statuses.get(key);
        if (st === 'pending' || st === 'failed') {
          batchCancelled.add(key);
          out.add(key);
        }
      }
      return out;
    });
    getActiveOrSentBatchMock.mockImplementation(async (keys: ReadonlyArray<string>) => {
      const out = new Set<string>();
      for (const key of keys) {
        const st = statuses.get(key);
        if (st === 'done' || st === 'processing') out.add(key);
      }
      return out;
    });

    await reconcileWebUntisClassregDeletions(payloads, { onlyIfUpsertExists: true });

    expect(batchCancelled).toEqual(singleCancelled);
    expect(enqueuedBatches).toHaveLength(1);
    expect(enqueuedBatches[0]).toEqual(singleCorrections);
    expect(enqueuedBatches[0]!.map((e) => e.idempotencyKey)).toEqual([
      'classreg:correction:card-done',
      'classreg:correction:card-processing',
    ]);
    expect(cancelPendingBatchMock).toHaveBeenCalledTimes(1);
    expect(getActiveOrSentBatchMock).toHaveBeenCalledTimes(1);
  });

  it('skips work when autoSyncDisciplinary is false or list is empty, and catches errors without throwing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const originalFlag = config.webuntis.autoSyncDisciplinary;
    try {
      await reconcileWebUntisClassregDeletions([], { onlyIfUpsertExists: true });
      expect(cancelPendingBatchMock).not.toHaveBeenCalled();

      (config.webuntis as { autoSyncDisciplinary: boolean }).autoSyncDisciplinary = false;
      await reconcileWebUntisClassregDeletions(
        [{ pupilId: 1, classId: 430, type: 'yellow', teacherUserId: 'u1', sourceId: 'c1' }],
        { onlyIfUpsertExists: true },
      );
      expect(cancelPendingBatchMock).not.toHaveBeenCalled();

      (config.webuntis as { autoSyncDisciplinary: boolean }).autoSyncDisciplinary = true;
      cancelPendingBatchMock.mockRejectedValueOnce(new Error('DB connection lost'));
      await expect(
        reconcileWebUntisClassregDeletions(
          [{ pupilId: 1, classId: 430, type: 'yellow', teacherUserId: 'u1', sourceId: 'c1' }],
          { onlyIfUpsertExists: true },
        ),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      (config.webuntis as { autoSyncDisciplinary: boolean }).autoSyncDisciplinary = originalFlag;
      errorSpy.mockRestore();
    }
  });

  it('benchmarks 60-card undo before vs after on a 20-connection pool (query count, peak checkouts, latency)', async () => {
    const POOL_MAX = 20;
    const QUERY_LATENCY_MS = 2;

    const createSimulatedPool = () => {
      let active = 0;
      let peakActive = 0;
      let totalQueries = 0;
      const waitQueue: Array<() => void> = [];

      const runQuery = async <T>(fn: () => T): Promise<T> => {
        if (active >= POOL_MAX) {
          await new Promise<void>((resolve) => waitQueue.push(resolve));
        }
        active += 1;
        totalQueries += 1;
        peakActive = Math.max(peakActive, active);
        try {
          await new Promise((resolve) => setTimeout(resolve, QUERY_LATENCY_MS));
          return fn();
        } finally {
          active -= 1;
          const next = waitQueue.shift();
          if (next) next();
        }
      };

      return {
        runQuery,
        stats: () => ({ totalQueries, peakActive }),
      };
    };

    // 60-card mixed batch: 20 pending, 20 done, 10 processing, 10 never-synced
    const occurredAt = new Date(2026, 10, 5, 9, 35);
    const payloads = Array.from({ length: 60 }, (_, idx) => ({
      pupilId: idx + 1,
      classId: 430,
      type: (idx % 2 === 0 ? 'yellow' : 'green') as 'yellow' | 'green',
      note: 'Sammelvergabe',
      occurredAt,
      teacherUserId: 'user-1',
      teacherShort: 'MUE',
      allowServiceAccountFallback: true,
      sourceId: `bench-card-${idx + 1}`,
    }));
    const statusByKey = new Map<string, 'pending' | 'done' | 'processing'>();
    payloads.forEach((p, idx) => {
      const key = `classreg:upsert:${p.sourceId}`;
      if (idx < 20) statusByKey.set(key, 'pending');
      else if (idx < 40) statusByKey.set(key, 'done');
      else if (idx < 50) statusByKey.set(key, 'processing');
    });

    // BEFORE: unbounded Promise.all of single-card reconcileWebUntisClassregDeletion
    const beforePool = createSimulatedPool();
    cancelPendingMock.mockImplementation((key: string) =>
      beforePool.runQuery(() => statusByKey.get(key) === 'pending'),
    );
    hasActiveOrSentMock.mockImplementation((key: string) =>
      beforePool.runQuery(() => {
        const st = statusByKey.get(key);
        return st === 'done' || st === 'processing';
      }),
    );
    const beforeStart = performance.now();
    await Promise.all(
      payloads.map((p) => reconcileWebUntisClassregDeletion(p, { onlyIfUpsertExists: true })),
    );
    const beforeDurationMs = performance.now() - beforeStart;
    const beforeStats = beforePool.stats();
    // Each of the 30 done/processing cards also enqueues 1 INSERT via enqueueWebUntisOutbox
    const beforeTotalWithInserts = beforeStats.totalQueries + enqueued.length;

    // AFTER: batched reconcileWebUntisClassregDeletions
    enqueued.length = 0;
    enqueuedBatches.length = 0;
    const afterPool = createSimulatedPool();
    cancelPendingBatchMock.mockImplementation((keys: ReadonlyArray<string>) =>
      afterPool.runQuery(() => new Set(keys.filter((k) => statusByKey.get(k) === 'pending'))),
    );
    getActiveOrSentBatchMock.mockImplementation((keys: ReadonlyArray<string>) =>
      afterPool.runQuery(
        () =>
          new Set(
            keys.filter((k) => {
              const st = statusByKey.get(k);
              return st === 'done' || st === 'processing';
            }),
          ),
      ),
    );
    enqueueBatchMock.mockImplementation((inputs) => afterPool.runQuery(() => inputs));

    const afterStart = performance.now();
    await reconcileWebUntisClassregDeletions(payloads, { onlyIfUpsertExists: true });
    const afterDurationMs = performance.now() - afterStart;
    const afterStats = afterPool.stats();

    expect(beforeTotalWithInserts).toBe(130); // 60 DELETE + 40 SELECT + 30 INSERT
    expect(beforeStats.peakActive).toBe(POOL_MAX); // Saturates all 20 connections
    expect(afterStats.totalQueries).toBe(3); // 1 DELETE + 1 SELECT + 1 INSERT
    expect(afterStats.peakActive).toBe(1); // Only 1 connection checked out at a time
    expect(enqueuedBatches).toHaveLength(1);
    expect(enqueuedBatches[0]).toHaveLength(30);
    expect(afterDurationMs).toBeLessThanOrEqual(beforeDurationMs);
  });
});

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function createMockClientFetch(handlers: {
  absencesRest?: () => Response;
  absencesRpc?: () => Response;
  classregEventsRpc?: () => Response;
}) {
  const counts = {
    authenticate: 0,
    absencesRest: 0,
    absencesRpc: 0,
    classregEventsRpc: 0,
  };

  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/api/token/new')) {
      return new Response('bearer-tok', { status: 200 });
    }

    if (url.includes('/api/rest/view/v1/fls/attendance/students/absences')) {
      counts.absencesRest += 1;
      return handlers.absencesRest ? handlers.absencesRest() : jsonResponse({ data: [] });
    }

    if (url.includes('/jsonrpc.do')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
      if (payload.method === 'authenticate') {
        counts.authenticate += 1;
        return jsonResponse(
          { result: { sessionId: 'sess-unit', personType: 2, personId: 242 } },
          200,
          { 'set-cookie': 'JSESSIONID=sess-unit; Path=/' },
        );
      }
      if (payload.method === 'getTimetableWithAbsences') {
        counts.absencesRpc += 1;
        return handlers.absencesRpc
          ? handlers.absencesRpc()
          : jsonResponse({ result: { periodsWithAbsences: [] } });
      }
      if (payload.method === 'getClassregEvents') {
        counts.classregEventsRpc += 1;
        return handlers.classregEventsRpc
          ? handlers.classregEventsRpc()
          : jsonResponse({ result: [] });
      }
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });

  return { fetchMock, counts };
}

describe('WebUntisClient multi-class filtering (absences & events)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('filters REST absences with a Set<number>, dropping other classes and missing classId in 1 request', async () => {
    const { fetchMock, counts } = createMockClientFetch({
      absencesRest: () =>
        jsonResponse({
          data: [
            { id: 1, studentId: 10, classId: 101, startTime: '0800', endTime: '0850', reason: 'Krank' },
            { id: 2, studentId: 11, classId: 102, startTime: '0800', endTime: '0850', reason: 'Arzt' },
            { id: 3, studentId: 12, classId: 103, startTime: '0800', endTime: '0850', reason: 'Unassigned' },
            { id: 4, studentId: 13, startTime: '0800', endTime: '0850', reason: 'No classId' },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getAbsences('2026-11-05', [101, 102]);
    expect(result.map((a) => a.id)).toEqual([1, 2]);
    expect(counts.absencesRest).toBe(1);
    expect(counts.absencesRpc).toBe(0);
  });

  it('returns [] immediately without network I/O when getAbsences receives an empty classId array', async () => {
    const { fetchMock } = createMockClientFetch({});
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getAbsences('2026-11-05', []);
    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back from REST to JSON-RPC for getAbsences and strictly filters by Set<number> dropping missing classId', async () => {
    const { fetchMock, counts } = createMockClientFetch({
      absencesRest: () => new Response('Not Found', { status: 404 }),
      absencesRpc: () =>
        jsonResponse({
          result: {
            periodsWithAbsences: [
              { id: 21, studentId: 10, date: 20261105, classId: 201, startTime: 800, endTime: 850, isExcused: true },
              { id: 22, studentId: 11, date: 20261105, classId: 202, startTime: 900, endTime: 950 },
              { id: 23, studentId: 12, date: 20261105, classId: 999, startTime: 900, endTime: 950 },
              { id: 24, studentId: 13, date: 20261105, startTime: 900, endTime: 950 },
            ],
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getAbsences('2026-11-05', [201, 202]);
    expect(result.map((a) => a.id)).toEqual([21, 22]);
    expect(result[0]!.startTime).toBe('0800');
    expect(counts.absencesRest).toBe(1);
    expect(counts.absencesRpc).toBe(1);
  });

  it('keeps records without classId when getAbsences is called unrestricted (classId undefined)', async () => {
    const { fetchMock } = createMockClientFetch({
      absencesRest: () =>
        jsonResponse({
          data: [
            { id: 1, studentId: 10, classId: 101, startTime: '0800', endTime: '0850' },
            { id: 2, studentId: 11, startTime: '0800', endTime: '0850' },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getAbsences('2026-11-05');
    expect(result.map((a) => a.id)).toEqual([1, 2]);
  });

  it('filters getRecentEvents by Set<number> and categoryId in 1 RPC call and drops missing classId', async () => {
    const { fetchMock, counts } = createMockClientFetch({
      classregEventsRpc: () =>
        jsonResponse({
          result: [
            { id: 1, date: 20261105, time: 900, studentId: 10, classId: 301, categoryId: 2, text: '[Gelbe Karte] Test' },
            { id: 2, date: 20261105, time: 910, studentId: 11, classId: 302, categoryId: 2, text: 'Hinweis' },
            { id: 3, date: 20261105, time: 920, studentId: 12, classId: 302, categoryId: 5, text: 'Other cat' },
            { id: 4, date: 20261105, time: 930, studentId: 13, classId: 999, categoryId: 2, text: 'Other class' },
            { id: 5, date: 20261105, time: 940, studentId: 14, categoryId: 2, text: 'Missing classId' },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getRecentEvents([301, 302], 2);
    expect(result.map((e) => e.id)).toEqual([1, 2]);
    expect(result[0]!.syncedFromSmile).toBe(true);
    expect(counts.classregEventsRpc).toBe(1);
  });

  it('returns [] immediately without network I/O when getRecentEvents receives an empty classId array', async () => {
    const { fetchMock } = createMockClientFetch({});
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const result = await client.getRecentEvents([]);
    expect(result).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent CSRF token fetches across parallel createKlassenbuchEntry calls', async () => {
    let authCalls = 0;
    let csrfCalls = 0;
    let createCalls = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/jsonrpc.do')) {
        authCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return jsonResponse(
          { result: { sessionId: 'sess-1', personType: 2, personId: 242 } },
          200,
          { 'set-cookie': 'JSESSIONID=abc123; Path=/WebUntis' },
        );
      }
      if (url.includes('/api/token/new')) {
        return new Response('tok-1', { status: 200 });
      }
      if (url.includes('/api/app/config')) {
        csrfCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse({ data: { csrfToken: 'csrf-shared-123' } });
      }
      if (url.includes('/api/classreg/events')) {
        createCalls += 1;
        return jsonResponse({ data: { id: 9000 + createCalls } });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        client.createKlassenbuchEntry({
          studentId: 100 + idx,
          classId: 430,
          date: '2026-11-05',
          time: '08:50',
          categoryId: 2,
          text: `[Gelbe Karte] Parallel ${idx}`,
        }),
      ),
    );

    expect(results.every((r) => r.success)).toBe(true);
    expect(authCalls).toBe(1);
    expect(csrfCalls).toBe(1);
    expect(createCalls).toBe(5);
  });
});
