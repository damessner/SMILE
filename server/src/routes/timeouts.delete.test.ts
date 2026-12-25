import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FastifyInstance } from 'fastify';

/**
 * DELETE /api/timeouts/:id — mistaken entries (e.g. a Time-Out recorded twice) must be
 * removable by the issuing teacher, leadership or admin, with an audit row keeping the
 * deleted snapshot. These tests pin the permission rule, the audit write and the
 * TIMEOUT_DELETED broadcast; the WS contract test pins the client handler.
 */

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  // Keep dotenv from loading the developer's real .env over these values.
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

const {
  dbSelectMock,
  dbDeleteReturningMock,
  dbInsertValuesMock,
  findPupilMock,
  isSchoolLeaderMock,
  broadcastMock,
  cancelOutboxMock,
  hasActiveOrSentOutboxMock,
  enqueueOutboxMock,
} = vi.hoisted(() => ({
  dbSelectMock: vi.fn<() => any[]>(() => []),
  dbDeleteReturningMock: vi.fn<() => any[]>(() => []),
  dbInsertValuesMock: vi.fn((_row?: unknown) => undefined),
  findPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId, fullName: 'Max Mustermann' })),
  isSchoolLeaderMock: vi.fn(async () => false),
  broadcastMock: vi.fn(async (_classId: number, _message: unknown) => undefined),
  cancelOutboxMock: vi.fn(async (_key: string) => true),
  hasActiveOrSentOutboxMock: vi.fn(async (_key: string) => false),
  enqueueOutboxMock: vi.fn(async (_input: unknown) => undefined),
}));

function makeChain(result: any) {
  const p: any = Promise.resolve(result);
  p.from = () => p;
  p.where = () => p;
  p.limit = () => p;
  p.orderBy = () => p;
  p.onConflictDoUpdate = () => p;
  p.onConflictDoNothing = () => p;
  p.returning = () => p;
  p.delete = () => p;
  return p;
}

const dbMock: any = {
  select: vi.fn((fields?: Record<string, unknown>) => {
    if (fields && 'webuntisAutoSyncCards' in fields) {
      return makeChain([{ webuntisAutoSyncCards: false }]);
    }
    if (fields && 'shortName' in fields) {
      return makeChain([{ shortName: 'HUB' }]);
    }
    return makeChain(dbSelectMock());
  }),
  delete: vi.fn(() => makeChain(dbDeleteReturningMock())),
  insert: vi.fn(() => ({
    values: vi.fn((row: unknown) => {
      dbInsertValuesMock(row);
      return makeChain([row]);
    }),
  })),
};
// `db.transaction(async (tx) => ...)` hands the callback the same chainable mock.
dbMock.transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(dbMock));

vi.mock('../db/index.js', () => ({
  getPool: vi.fn(() => ({ query: vi.fn(async () => ({ rows: [] })) })),
  db: dbMock,
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    findPupilInClass: findPupilMock,
    getPupil: vi.fn(async (pupilId: number) => ({ id: pupilId })),
    isSchoolLeader: isSchoolLeaderMock,
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
}));

vi.mock('../lib/webuntis/outbox.js', () => ({
  cancelPendingWebUntisOutboxByKey: cancelOutboxMock,
  hasActiveOrSentWebUntisOutboxByKey: hasActiveOrSentOutboxMock,
  enqueueWebUntisOutbox: enqueueOutboxMock,
}));

let app: FastifyInstance | null = null;
let currentUser: { id: string; username: string; role: 'admin' | 'teacher' | 'pupil'; teacherId?: number } = {
  id: 'u1',
  username: 'tester',
  role: 'teacher',
  teacherId: 42,
};

const INCIDENT_ID = '0a4a88cd-2379-4ae4-a482-dd4b14d94bfb';
const incident = {
  id: INCIDENT_ID,
  pupilId: 6120,
  classId: 430,
  kind: 'timeout',
  status: 'resolved',
  sentByTeacherId: 42,
  sentAt: new Date('2026-11-30T08:05:35Z'),
  recordedAt: new Date('2026-11-30T08:05:35Z'),
  retroactive: false,
  taskAssignment: 'Arbeitsblatt',
  resolvedAt: new Date('2026-11-30T08:30:04Z'),
  resolutionNote: 'Automatisch beendet (Stundenende)',
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { timeoutRoutes } = await import('./timeouts.js');
  const Fastify = (await import('fastify')).default;
  app = Fastify();
  app.decorate('authenticate', async (request: any) => {
    request.authUser = currentUser;
  });
  await app.register(timeoutRoutes, { prefix: '/api/timeouts' });
  await app.ready();

  for (const key of Object.keys(process.env)) {
    if (!(key in TEST_ENV)) delete process.env[key];
  }
  Object.assign(process.env, saved);
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  currentUser = { id: 'u1', username: 'tester', role: 'teacher', teacherId: 42 };
  dbSelectMock.mockReturnValue([incident]);
  dbDeleteReturningMock.mockReturnValue([incident]);
  findPupilMock.mockResolvedValue({ id: 6120, fullName: 'Max Mustermann' } as never);
  isSchoolLeaderMock.mockResolvedValue(false as never);
  cancelOutboxMock.mockResolvedValue(true);
  hasActiveOrSentOutboxMock.mockResolvedValue(false);
  enqueueOutboxMock.mockResolvedValue(undefined);
});

const del = (id: string) => app!.inject({ method: 'DELETE', url: `/api/timeouts/${id}` });

describe('DELETE /api/timeouts/:id — mistaken Time-Out entries', () => {
  it('rejects a malformed id with 400', async () => {
    const res = await del('not-a-uuid');
    expect(res.statusCode).toBe(400);
  });

  it('answers 404 when the incident does not exist', async () => {
    dbSelectMock.mockReturnValue([]);
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(404);
  });

  it('refuses a teacher who did not issue the entry (403)', async () => {
    currentUser = { id: 'u2', username: 'other', role: 'teacher', teacherId: 7 };
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(403);
    expect(dbMock.delete).not.toHaveBeenCalled();
  });

  it('lets the issuing teacher delete — even an already resolved entry — with audit row + broadcast', async () => {
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, id: INCIDENT_ID });

    // audit row carries the full deleted snapshot
    const auditRow: any = dbInsertValuesMock.mock.calls
      .map((c) => c[0])
      .find((r: any) => r?.action === 'TIMEOUT_DELETED');
    expect(auditRow).toBeTruthy();
    expect(auditRow.entity).toBe('timeout_incident');
    expect(auditRow.entityId).toBe(INCIDENT_ID);
    expect(auditRow.payload.deletedByIssuer).toBe(true);
    expect(auditRow.payload.incident.pupilId).toBe(6120);
    expect(auditRow.payload.incident.taskAssignment).toBe('Arbeitsblatt');

    // WS event reaches the class room and the LW room
    const types = broadcastMock.mock.calls.map((c) => (c[1] as any)?.type);
    expect(types).toContain('TIMEOUT_DELETED');
    expect(broadcastMock).toHaveBeenCalledWith(430, expect.objectContaining({ incidentId: INCIDENT_ID }));
  });

  it('lets an admin delete any entry', async () => {
    currentUser = { id: 'a1', username: 'admin', role: 'admin' };
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
  });

  it('lets school leadership delete any entry', async () => {
    currentUser = { id: 'u3', username: 'lead', role: 'teacher', teacherId: 99 };
    isSchoolLeaderMock.mockResolvedValue(true as never);
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    const auditRow: any = dbInsertValuesMock.mock.calls
      .map((c) => c[0])
      .find((r: any) => r?.action === 'TIMEOUT_DELETED');
    expect(auditRow.payload.deletedByIssuer).toBe(false);
  });

  it('refuses pupils outright', async () => {
    currentUser = { id: 'p1', username: 'pupil', role: 'pupil', teacherId: 7 };
    const res = await del(INCIDENT_ID);
    expect([401, 403]).toContain(res.statusCode);
    expect(dbMock.delete).not.toHaveBeenCalled();
  });

  it('cancels a pending or failed outbox row without queuing a [Korrektur] entry', async () => {
    cancelOutboxMock.mockResolvedValueOnce(true);
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(cancelOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(enqueueOutboxMock).not.toHaveBeenCalled();
  });

  it('skips queuing [Korrektur] when deleting a Time-Out that was never synced (opted-out teacher)', async () => {
    cancelOutboxMock.mockResolvedValueOnce(false);
    hasActiveOrSentOutboxMock.mockResolvedValueOnce(false);
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(cancelOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(hasActiveOrSentOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(enqueueOutboxMock).not.toHaveBeenCalled();
  });

  it('queues a [Korrektur] entry with pupil name and teacher short name when the original outbox row is done or processing', async () => {
    cancelOutboxMock.mockResolvedValueOnce(false);
    hasActiveOrSentOutboxMock.mockResolvedValueOnce(true);
    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(cancelOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(hasActiveOrSentOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(enqueueOutboxMock).toHaveBeenCalledTimes(1);
    expect(enqueueOutboxMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        kind: 'classreg_correction',
        idempotencyKey: `classreg:correction:${INCIDENT_ID}`,
        payload: expect.objectContaining({
          pupilId: 6120,
          classId: 430,
          eventKind: 'timeout',
          pupilName: 'Max Mustermann',
          teacherShort: 'HUB',
          text: '[Korrektur] Der folgende Eintrag wurde in SMILE zurückgezogen: Max Mustermann: „Time-Out: Arbeitsblatt“ (HUB)',
          sourceId: INCIDENT_ID,
        }),
      }),
    );
  });

  it('reconciles WebUntis when deleting a cooldown entry (cancels pending or ignores if never synced)', async () => {
    const cooldownIncident = { ...incident, kind: 'cooldown' };
    dbSelectMock.mockReturnValueOnce([cooldownIncident]);
    dbDeleteReturningMock.mockReturnValueOnce([cooldownIncident]);
    cancelOutboxMock.mockResolvedValueOnce(true);

    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(cancelOutboxMock).toHaveBeenCalledWith(`classreg:upsert:${INCIDENT_ID}`);
    expect(enqueueOutboxMock).not.toHaveBeenCalled();
  });

  it('still returns HTTP 200 and logs error when WebUntis reconciliation fails', async () => {
    cancelOutboxMock.mockRejectedValueOnce(new Error('outbox db unavailable'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await del(INCIDENT_ID);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, id: INCIDENT_ID });
    expect(errorSpy).toHaveBeenCalledWith(
      '[WebUntis] Klassenbucheintrag konnte nicht in die Warteschlange gestellt werden:',
      'outbox db unavailable',
    );
    errorSpy.mockRestore();
  });
});
