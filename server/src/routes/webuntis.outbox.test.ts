import { describe, expect, it, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { auditLogs, pupils, schoolClasses, webuntisSyncOutbox } from '../db/schema.js';

interface MockOutboxRow {
  id: string;
  userId: string;
  kind: 'classreg_upsert' | 'classreg_correction';
  status: 'pending' | 'processing' | 'done' | 'failed';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: Date;
  createdAt: Date;
  updatedAt: Date;
  payload: Record<string, unknown>;
}

const mockState = vi.hoisted(() => ({
  outboxRows: [] as MockOutboxRow[],
  pupilRows: [] as Array<{ id: number; fullName: string }>,
  classRows: [] as Array<{ id: number; name: string }>,
  auditRows: [] as Array<Record<string, unknown>>,
  hasPersonalClient: false,
  hasServiceClient: false,
  processCalls: [] as Array<Record<string, unknown>>,
  processResult: { processed: 1, succeeded: 1, retried: 0, failed: 0 },
  nextUpdateIds: null as string[] | null,
  nextDeleteIds: null as string[] | null,
}));

vi.mock('../lib/webuntis/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/webuntis/client.js')>();
  return {
    ...actual,
    getWebUntisClientForUser: vi.fn(async () =>
      mockState.hasPersonalClient ? { client: {} as any, account: 'personal' as const } : null,
    ),
    getWebUntisServiceClient: vi.fn(() => (mockState.hasServiceClient ? ({} as any) : null)),
  };
});

vi.mock('../lib/webuntis/outbox.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/webuntis/outbox.js')>();
  return {
    ...actual,
    processWebUntisOutbox: vi.fn(async (opts: Record<string, unknown> = {}) => {
      mockState.processCalls.push(opts);
      return mockState.processResult;
    }),
  };
});

function collectParams(node: any): unknown[] {
  if (!node || typeof node !== 'object') return [];
  if ('encoder' in node && 'value' in node) return [node.value];
  if (Array.isArray(node)) return node.flatMap(collectParams);
  if (Array.isArray(node.queryChunks)) return node.queryChunks.flatMap(collectParams);
  return [];
}

function extractEqFilters(expr: any): Array<{ column: string; value: unknown }> {
  if (!expr || typeof expr !== 'object') return [];
  const results: Array<{ column: string; value: unknown }> = [];
  const chunks = expr.queryChunks;
  if (Array.isArray(chunks)) {
    const colChunk = chunks.find(
      (c: any) => c && typeof c === 'object' && 'name' in c && 'table' in c,
    );
    if (colChunk) {
      const params = collectParams(chunks);
      if (params.length > 0) {
        results.push({
          column: colChunk.name,
          value: params.length === 1 ? params[0] : params,
        });
        return results;
      }
    }
    for (const chunk of chunks) {
      results.push(...extractEqFilters(chunk));
    }
  }
  return results;
}

function matchesRow(
  row: MockOutboxRow,
  filters: Array<{ column: string; value: unknown }>,
): boolean {
  const mapCol = (col: string): unknown => {
    if (col === 'id') return row.id;
    if (col === 'user_id') return row.userId;
    if (col === 'status') return row.status;
    return undefined;
  };
  return filters.every(({ column, value }) => {
    const actual = mapCol(column);
    if (Array.isArray(value)) return value.includes(actual);
    return actual === value;
  });
}

vi.mock('../db/index.js', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('../db/index.js')>()),
    db: {
      select: () => ({
        from: (tbl: unknown) => ({
          where: (cond: unknown) => {
            const filters = extractEqFilters(cond);
            if (tbl === pupils) {
              const idFilter = filters.find((f) => f.column === 'id');
              const ids = idFilter
                ? Array.isArray(idFilter.value)
                  ? idFilter.value
                  : [idFilter.value]
                : [];
              return Promise.resolve(mockState.pupilRows.filter((p) => ids.includes(p.id)));
            }
            if (tbl === schoolClasses) {
              const idFilter = filters.find((f) => f.column === 'id');
              const ids = idFilter
                ? Array.isArray(idFilter.value)
                  ? idFilter.value
                  : [idFilter.value]
                : [];
              return Promise.resolve(mockState.classRows.filter((c) => ids.includes(c.id)));
            }
            const matched =
              tbl === webuntisSyncOutbox
                ? mockState.outboxRows.filter((r) => matchesRow(r, filters))
                : [];
            return {
              orderBy: () => ({
                limit: () => Promise.resolve(matched),
              }),
              limit: (n: number) => Promise.resolve(matched.slice(0, n)),
            };
          },
        }),
      }),
      update: (tbl: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: (cond: unknown) => ({
            returning: () => {
              if (tbl !== webuntisSyncOutbox) return Promise.resolve([]);
              const filters = extractEqFilters(cond);
              const matched = mockState.outboxRows.filter((r) => matchesRow(r, filters));
              for (const r of matched) {
                Object.assign(r, patch);
              }
              return Promise.resolve(matched.map((r) => ({ id: r.id })));
            },
          }),
        }),
      }),
      delete: (tbl: unknown) => ({
        where: (cond: unknown) => ({
          returning: () => {
            if (tbl !== webuntisSyncOutbox) return Promise.resolve([]);
            const filters = extractEqFilters(cond);
            const matched = mockState.outboxRows.filter((r) => matchesRow(r, filters));
            const matchedIds = new Set(matched.map((r) => r.id));
            mockState.outboxRows = mockState.outboxRows.filter((r) => !matchedIds.has(r.id));
            return Promise.resolve(matched.map((r) => ({ id: r.id })));
          },
        }),
      }),
      insert: (tbl: unknown) => ({
        values: (val: Record<string, unknown>) => {
          if (tbl === auditLogs) {
            mockState.auditRows.push(val);
          }
          return Promise.resolve();
        },
      }),
    },
    getPool: vi.fn(),
  };
});

const TEST_ENV = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  SUBMISSION_DEADLINE: '2099-01-01T00:00:00.000Z',
};

const USER_ID = '00000000-0000-0000-0000-000000000001';
const OTHER_USER_ID = '00000000-0000-0000-0000-000000000002';
const ROW_FALLBACK_ID = '11111111-1111-4111-8111-111111111111';
const ROW_PERSONAL_ID = '22222222-2222-4222-8222-222222222222';
const ROW_PENDING_ID = '33333333-3333-4333-8333-333333333333';
const ROW_PROCESSING_ID = '44444444-4444-4444-8444-444444444444';
const ROW_OTHER_USER_ID = '55555555-5555-4555-8555-555555555555';

function makeRow(overrides: Partial<MockOutboxRow> = {}): MockOutboxRow {
  const now = new Date('2026-12-11T09:40:00Z');
  return {
    id: ROW_FALLBACK_ID,
    userId: USER_ID,
    kind: 'classreg_upsert',
    status: 'failed',
    attempts: 3,
    maxAttempts: 8,
    lastError: 'WebUntis kurz nicht erreichbar',
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
    payload: {
      pupilId: 101,
      classId: 10,
      eventKind: 'green',
      text: '[Grüne Karte] Hilfe',
      categoryId: 1,
      date: '2026-12-11',
      time: '09:40',
      allowServiceAccountFallback: true,
    },
    ...overrides,
  };
}

describe('WebUntis Outbox Routes (fallback retry, single retry, discard)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    Object.assign(process.env, TEST_ENV);
    const { buildServer } = await import('../index.js');
    app = await buildServer(async (uid) => ({
      sessionVersion: 0,
      mustChangePassword: false,
      teacherActive: true,
      ...(uid === OTHER_USER_ID ? { role: 'admin' as const } : {}),
    }));
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.outboxRows = [];
    mockState.pupilRows = [{ id: 101, fullName: 'Emma Pichler' }];
    mockState.classRows = [{ id: 10, name: '3a' }];
    mockState.auditRows = [];
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = false;
    mockState.processCalls = [];
    mockState.processResult = { processed: 1, succeeded: 1, retried: 0, failed: 0 };
  });

  const signTeacher = (extra: Record<string, unknown> = {}) =>
    app.jwt.sign({
      id: USER_ID,
      role: 'teacher',
      username: 'OFJ',
      teacherId: 242,
      ...extra,
    });

  it('GET /api/webuntis/outbox returns pupilName, className, canRetry, deliveryMode, canRetryAny, and serviceAccountAvailable', async () => {
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = true;
    mockState.outboxRows = [
      makeRow({
        id: ROW_FALLBACK_ID,
        status: 'failed',
        payload: {
          pupilId: 101,
          classId: 10,
          eventKind: 'green',
          text: '[Grüne Karte] Mitarbeit',
          date: '2026-12-11',
          time: '09:40',
          allowServiceAccountFallback: true,
        },
      }),
      makeRow({
        id: ROW_PERSONAL_ID,
        status: 'failed',
        payload: {
          pupilId: 102,
          pupilName: 'Anna Hofer',
          classId: 10,
          eventKind: 'timeout',
          text: '[Time-Out] Stillarbeit',
          date: '2026-12-11',
          time: '08:15',
          allowServiceAccountFallback: false,
        },
      }),
    ];

    const res = await app.inject({
      method: 'GET',
      url: '/api/webuntis/outbox',
      headers: { authorization: `Bearer ${signTeacher()}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.failedCount).toBe(2);
    expect(body.pendingCount).toBe(0);
    expect(body.canRetryAny).toBe(true);
    expect(body.serviceAccountAvailable).toBe(true);
    expect(body.items[0]).toMatchObject({
      id: ROW_FALLBACK_ID,
      pupilName: 'Emma Pichler',
      className: '3a',
      canRetry: true,
      deliveryMode: 'service',
    });
    expect(body.items[1]).toMatchObject({
      id: ROW_PERSONAL_ID,
      pupilName: 'Anna Hofer',
      className: '3a',
      canRetry: false,
      deliveryMode: 'personal',
    });
  });

  it('POST /api/webuntis/outbox/retry retries only fallback-eligible rows when disconnected and leaves personal-only rows failed', async () => {
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = true;
    mockState.outboxRows = [
      makeRow({ id: ROW_FALLBACK_ID, status: 'failed' }),
      makeRow({
        id: ROW_PERSONAL_ID,
        status: 'failed',
        payload: {
          pupilId: 101,
          classId: 10,
          eventKind: 'red',
          text: '[Rote Karte]',
          date: '2026-12-11',
          time: '09:40',
          allowServiceAccountFallback: false,
        },
      }),
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/webuntis/outbox/retry',
      headers: { authorization: `Bearer ${signTeacher()}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.requeued).toBe(1);
    expect(mockState.processCalls).toHaveLength(1);
    expect(mockState.processCalls[0]).toMatchObject({
      userId: USER_ID,
      ids: [ROW_FALLBACK_ID],
    });
    expect(mockState.outboxRows.find((r) => r.id === ROW_FALLBACK_ID)?.status).toBe('pending');
    expect(mockState.outboxRows.find((r) => r.id === ROW_PERSONAL_ID)?.status).toBe('failed');
    expect(mockState.auditRows.some((a) => a.action === 'WEBUNTIS_OUTBOX_RETRY')).toBe(true);
  });

  it('POST /api/webuntis/outbox/retry returns 409 WEBUNTIS_NOT_CONNECTED when zero failed rows are eligible', async () => {
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = true;
    mockState.outboxRows = [
      makeRow({
        id: ROW_PERSONAL_ID,
        status: 'failed',
        payload: {
          pupilId: 101,
          classId: 10,
          eventKind: 'red',
          text: '[Rote Karte]',
          date: '2026-12-11',
          time: '09:40',
          allowServiceAccountFallback: false,
        },
      }),
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/webuntis/outbox/retry',
      headers: { authorization: `Bearer ${signTeacher()}` },
    });

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('WEBUNTIS_NOT_CONNECTED');
  });

  it('POST /api/webuntis/outbox/:id/retry retries a single fallback row without touching other failed rows', async () => {
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = true;
    mockState.outboxRows = [
      makeRow({ id: ROW_FALLBACK_ID, status: 'failed' }),
      makeRow({ id: ROW_PERSONAL_ID, status: 'failed' }),
    ];

    const res = await app.inject({
      method: 'POST',
      url: `/api/webuntis/outbox/${ROW_FALLBACK_ID}/retry`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });

    expect(res.statusCode).toBe(200);
    expect(mockState.processCalls).toHaveLength(1);
    expect(mockState.processCalls[0]).toMatchObject({
      limit: 1,
      userId: USER_ID,
      ids: [ROW_FALLBACK_ID],
    });
    expect(mockState.outboxRows.find((r) => r.id === ROW_PERSONAL_ID)?.status).toBe('failed');
  });

  it('POST /api/webuntis/outbox/:id/retry rejects personal-only row without account (409), processing row (409), and other user row (404)', async () => {
    mockState.hasPersonalClient = false;
    mockState.hasServiceClient = true;
    mockState.outboxRows = [
      makeRow({
        id: ROW_PERSONAL_ID,
        status: 'failed',
        payload: { allowServiceAccountFallback: false },
      }),
      makeRow({ id: ROW_PROCESSING_ID, status: 'processing' }),
      makeRow({ id: ROW_OTHER_USER_ID, userId: OTHER_USER_ID, status: 'failed' }),
    ];

    const resPersonal = await app.inject({
      method: 'POST',
      url: `/api/webuntis/outbox/${ROW_PERSONAL_ID}/retry`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resPersonal.statusCode).toBe(409);
    expect(JSON.parse(resPersonal.body).code).toBe('WEBUNTIS_NOT_CONNECTED');

    const resProcessing = await app.inject({
      method: 'POST',
      url: `/api/webuntis/outbox/${ROW_PROCESSING_ID}/retry`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resProcessing.statusCode).toBe(409);

    const resOther = await app.inject({
      method: 'POST',
      url: `/api/webuntis/outbox/${ROW_OTHER_USER_ID}/retry`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resOther.statusCode).toBe(404);
  });

  it('DELETE /api/webuntis/outbox/:id deletes pending/failed own rows, logs audit, and rejects processing/other-user rows', async () => {
    mockState.outboxRows = [
      makeRow({ id: ROW_FALLBACK_ID, status: 'failed' }),
      makeRow({ id: ROW_PENDING_ID, status: 'pending' }),
      makeRow({ id: ROW_PROCESSING_ID, status: 'processing' }),
      makeRow({ id: ROW_OTHER_USER_ID, userId: OTHER_USER_ID, status: 'failed' }),
    ];

    const resFailed = await app.inject({
      method: 'DELETE',
      url: `/api/webuntis/outbox/${ROW_FALLBACK_ID}`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resFailed.statusCode).toBe(200);
    expect(JSON.parse(resFailed.body)).toEqual({ success: true, deleted: 1 });
    expect(mockState.auditRows.some((a) => a.action === 'WEBUNTIS_OUTBOX_DISCARDED')).toBe(true);

    const resPending = await app.inject({
      method: 'DELETE',
      url: `/api/webuntis/outbox/${ROW_PENDING_ID}`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resPending.statusCode).toBe(200);

    const resProcessing = await app.inject({
      method: 'DELETE',
      url: `/api/webuntis/outbox/${ROW_PROCESSING_ID}`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resProcessing.statusCode).toBe(409);

    const resOther = await app.inject({
      method: 'DELETE',
      url: `/api/webuntis/outbox/${ROW_OTHER_USER_ID}`,
      headers: { authorization: `Bearer ${signTeacher()}` },
    });
    expect(resOther.statusCode).toBe(404);
  });

  it('DELETE /api/webuntis/outbox/failed deletes only caller failed rows and writes an audit log', async () => {
    mockState.outboxRows = [
      makeRow({ id: ROW_FALLBACK_ID, status: 'failed' }),
      makeRow({ id: ROW_PENDING_ID, status: 'pending' }),
      makeRow({ id: ROW_OTHER_USER_ID, userId: OTHER_USER_ID, status: 'failed' }),
    ];

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/webuntis/outbox/failed',
      headers: { authorization: `Bearer ${signTeacher()}` },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ success: true, deleted: 1 });
    expect(mockState.outboxRows.map((r) => r.id)).toEqual([ROW_PENDING_ID, ROW_OTHER_USER_ID]);
    expect(
      mockState.auditRows.some(
        (a) => a.action === 'WEBUNTIS_OUTBOX_CLEARED_FAILED' && (a.payload as any)?.deleted === 1,
      ),
    ).toBe(true);
  });

  it('rejects pupil and viewAs sessions across all outbox routes', async () => {
    const pupilToken = app.jwt.sign({
      id: USER_ID,
      role: 'pupil',
      username: 'pupil1',
      pupilId: 101,
    });
    const viewAsToken = signTeacher({
      viewAs: true,
      act: OTHER_USER_ID,
      actUsername: 'SLC',
      actSessionVersion: 0,
    });

    for (const [method, url] of [
      ['GET', '/api/webuntis/outbox'],
      ['POST', '/api/webuntis/outbox/retry'],
      ['POST', `/api/webuntis/outbox/${ROW_FALLBACK_ID}/retry`],
      ['DELETE', '/api/webuntis/outbox/failed'],
      ['DELETE', `/api/webuntis/outbox/${ROW_FALLBACK_ID}`],
    ] as const) {
      const r1 = await app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${pupilToken}` },
      });
      expect(r1.statusCode).toBe(403);
      const r2 = await app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${viewAsToken}` },
      });
      expect(r2.statusCode).toBe(403);
    }
  });
});
