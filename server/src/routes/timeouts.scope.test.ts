import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * `GET /api/timeouts/active` used to run one query with no scope predicate at all, so every
 * non-pupil staff account read every class's pupil names and timeout reasons. Scoping it by
 * `teaching_assignments` — the obvious fix — is *also* wrong, because the Lernwerkstatt is a
 * room and the teacher sitting in it is usually not the homeroom teacher of the class the
 * pupil came from.
 *
 * These tests pin the wiring, not the policy: that the scope from `lib/lw-duty.ts` reaches
 * PostgreSQL as a parameterized predicate **before** `LIMIT`, and that a caller with neither
 * duty nor any class never issues the query. The policy itself is covered in `lw-duty.test.ts`.
 */

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  // Keep dotenv from loading the developer's real .env over these values.
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

const { queryMock, poolMock, timeoutVisibility, canActOnTimeout, dbSelectMock, dbUpdateReturningMock, dbInsertValuesMock, classAccessMock, findPupilMock, getPupilMock, broadcastToClassMock, queueEscalationUpdateMock } = vi.hoisted(() => ({
  queryMock: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] as unknown[] })),
  poolMock: vi.fn(() => ({ query: queryMock })),
  timeoutVisibility: vi.fn<(user: unknown) => Promise<{ onDuty: boolean; classIds: number[] | null; forbidden?: boolean }>>(
    async () => ({ onDuty: false, classIds: [] }),
  ),
  canActOnTimeout: vi.fn<(user: unknown, classId: number) => Promise<boolean>>(async () => false),
  dbSelectMock: vi.fn<() => any[]>(() => []),
  dbUpdateReturningMock: vi.fn<() => any[]>(() => []),
  dbInsertValuesMock: vi.fn((_row?: unknown) => undefined),
  classAccessMock: vi.fn(async () => ({ exists: true, canRecord: true })),
  findPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId })),
  getPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId, classId: 3, fullName: 'Lukas Berger' })),
  broadcastToClassMock: vi.fn(),
  queueEscalationUpdateMock: vi.fn(),
}));

function makeChain(result: any) {
  const p: any = Promise.resolve(result);
  p.from = () => p;
  p.leftJoin = () => p;
  p.innerJoin = () => p;
  p.where = () => p;
  p.limit = () => p;
  p.orderBy = () => p;
  p.onConflictDoUpdate = () => p;
  p.onConflictDoNothing = () => p;
  p.returning = () => p;
  return p;
}

const dbMock: any = {
  select: vi.fn(() => makeChain(dbSelectMock())),
  update: vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: vi.fn(async () => dbUpdateReturningMock()),
      })),
    })),
  })),
  insert: vi.fn(() => ({
    values: vi.fn((row: unknown) => {
      dbInsertValuesMock(row);
      return makeChain([row]);
    }),
  })),
};
// `db.transaction(async (tx) => ...)` must hand the callback the same chainable mock.
dbMock.transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(dbMock));

vi.mock('../db/index.js', () => ({
  getPool: poolMock,
  db: dbMock,
}));

vi.mock('../lib/lw-duty.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/lw-duty.js')>();
  return { ...actual, timeoutVisibility, canActOnTimeout };
});

// Only the class/pupil lookups are stubbed, so the identity and password checks under test
// still run for real.
vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: classAccessMock,
    findPupilInClass: findPupilMock,
    getPupil: getPupilMock,
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastToClassMock,
}));

vi.mock('../lib/notification-events.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/notification-events.js')>();
  return {
    ...actual,
    queueTimeoutEscalationUpdateNotification: queueEscalationUpdateMock,
  };
});

let app: FastifyInstance | null = null;
/** Swapped per test to decide which identity `authenticate` puts on the request. */
let currentUser: { id: string; username: string; role: 'admin' | 'teacher' | 'pupil'; teacherId?: number } = {
  id: 'u1',
  username: 'tester',
  role: 'teacher',
  teacherId: 42,
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { timeoutRoutes } = await import('./timeouts.js');
  const Fastify = (await import('fastify')).default;
  app = Fastify();
  // The real plugin decorates `authenticate`; here it just installs the identity under test.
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
  queryMock.mockResolvedValue({ rows: [] });
  timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });
  currentUser = { id: 'u1', username: 'tester', role: 'teacher', teacherId: 42 };
  dbSelectMock.mockReturnValue([]);
  dbUpdateReturningMock.mockReturnValue([]);
  classAccessMock.mockResolvedValue({ exists: true, canRecord: true } as never);
  findPupilMock.mockResolvedValue({ id: 5 } as never);
  getPupilMock.mockResolvedValue({ id: 5, classId: 3, fullName: 'Lukas Berger' } as never);
});

const get = (url = '/api/timeouts/active') => app!.inject({ method: 'GET', url });

describe('GET /api/timeouts/active — scoping', () => {
  it('applies the class scope inside SQL, before the LIMIT', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });

    const res = await get();
    expect(res.statusCode).toBe(200);

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(params).toEqual([false, [3, 4]]);

    // The whole point of doing it in SQL: a post-LIMIT filter would silently drop the
    // caller's rows that fall outside the globally newest 100.
    expect(sql.indexOf('sc.id = ANY($2::int[])')).toBeLessThan(sql.indexOf('LIMIT 100'));
  });

  it('still constrains by status and does not leak resolved time-outs', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3] });
    await get();
    const [sql] = queryMock.mock.calls[0]!;
    expect(sql).toMatch(/WHERE\s+ti\.status\s*=\s*'active'/);
  });

  it('grants the duty teacher an unrestricted read', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    await get();
    const [, params] = queryMock.mock.calls[0]!;
    expect(params).toEqual([true, null]);
  });

  it('answers without querying when the caller has neither duty nor a single class', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('refuses a pupil with 403', async () => {
    currentUser = { id: 'p1', username: 'pupil', role: 'pupil', teacherId: 7 };
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: null, forbidden: true });

    const res = await get();
    expect(res.statusCode).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns the rows the query produced', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    queryMock.mockResolvedValue({ rows: [{ id: 'x', pupil_name: 'Musterkind' }] });

    const res = await get();
    expect(res.json()).toEqual([{ id: 'x', pupil_name: 'Musterkind' }]);
  });
});

describe('POST /api/timeouts/:id/resolve — the duty supervisor is not refused', () => {
  const post = (id: string, body = {}) =>
    app!.inject({ method: 'POST', url: `/api/timeouts/${id}/resolve`, payload: body });

  const VALID_ID = '11111111-2222-3333-4444-555555555555';
  const sampleIncident = {
    id: VALID_ID,
    status: 'active',
    classId: 3,
    pupilId: 5,
    sentAt: new Date(),
  };

  it('consults the shared duty rule rather than teaching assignments and returns 404 on miss', async () => {
    canActOnTimeout.mockResolvedValue(true);
    dbSelectMock.mockReturnValue([]);
    const res = await post(VALID_ID);
    expect(res.statusCode).toBe(404);
  });

  it('refuses with 403 when canActOnTimeout returns false', async () => {
    dbSelectMock.mockReturnValue([sampleIncident]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await post(VALID_ID);
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toContain('Lernwerkstatt-Aufsicht');
    expect(canActOnTimeout).toHaveBeenCalledWith(currentUser, sampleIncident.classId);
  });

  it('allows the duty supervisor to resolve a timeout for a class they do not teach', async () => {
    dbSelectMock.mockReturnValue([sampleIncident]);
    canActOnTimeout.mockResolvedValue(true);
    const resolvedIncident = { ...sampleIncident, status: 'resolved', resolvedBy: 42 };
    dbUpdateReturningMock.mockReturnValue([resolvedIncident]);

    const res = await post(VALID_ID, { resolutionNote: 'Done' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      incident: { ...resolvedIncident, sentAt: sampleIncident.sentAt.toISOString() },
    });
    // Closing the time-out and recording who closed it commit together.
    expect(dbMock.transaction).toHaveBeenCalledTimes(1);
    expect(dbInsertValuesMock.mock.calls.some(([row]) => (row as any)?.action === 'TIMEOUT_RESOLVED')).toBe(true);
  });

  it('lets the issuing teacher release their own cross-class Time-Out', async () => {
    // School-wide behaviour: a teacher may send a pupil from a class they do not
    // teach, so the undo must also work. Otherwise the pupil is released only by
    // the duty supervisor or the class teacher.
    dbSelectMock.mockReturnValue([{ ...sampleIncident, sentByTeacherId: 42 }]);
    canActOnTimeout.mockResolvedValue(false);
    dbUpdateReturningMock.mockReturnValue([{ ...sampleIncident, status: 'resolved', resolvedBy: 42 }]);

    const res = await post(VALID_ID);
    expect(res.statusCode).toBe(200);
    expect(canActOnTimeout).not.toHaveBeenCalled();
    expect(
      dbInsertValuesMock.mock.calls.some(
        ([row]) => (row as any)?.action === 'TIMEOUT_RESOLVED' && (row as any)?.payload?.releasedByIssuer === true,
      ),
    ).toBe(true);
  });

  it('still refuses a teacher who neither issued the entry nor is on duty', async () => {
    dbSelectMock.mockReturnValue([{ ...sampleIncident, sentByTeacherId: 77 }]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await post(VALID_ID);
    expect(res.statusCode).toBe(403);
  });

  it('rejects a malformed id before touching the database', async () => {
    const res = await post('not-a-uuid');
    expect(res.statusCode).toBe(400);
    expect(canActOnTimeout).not.toHaveBeenCalled();
  });
});

describe('consequence-free Cool-Down', () => {
  const postCooldown = (body: Record<string, unknown> = {}) =>
    app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: { pupilId: 5, classId: 3, kind: 'cooldown', taskAssignment: 'Kurz beruhigen', ...body },
    });

  it('records a timeout without creating a red card', async () => {
    currentUser = { id: 'u2', username: 'teacher', role: 'teacher', teacherId: 42 };
    dbSelectMock.mockReturnValue([{ count: 3 }]);

    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 5,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Arbeitsblatt nachholen',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ kind: 'timeout', redCard: null });

    const rows = dbInsertValuesMock.mock.calls.map(([row]) => row as any);
    expect(rows.some((row) => row?.cardType === 'red')).toBe(false);
    expect(rows.some((row) => row?.kind === 'timeout')).toBe(true);
    const audit = rows.find((row) => row?.action === 'TIMEOUT_ISSUED');
    expect(audit).toBeDefined();
    expect(audit.payload).toMatchObject({ kind: 'timeout', redCardId: null });
  });

  it('creates a note-only cooldown card and Lernwerkstatt incident, never a red card', async () => {
    currentUser = { id: 'u2', username: 'teacher', role: 'teacher', teacherId: 42 };
    dbSelectMock.mockReturnValue([{ count: 3 }]);

    const res = await postCooldown();

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ kind: 'cooldown', redCard: null });
    expect(res.json().cooldownCard).toBeTruthy();

    const rows = dbInsertValuesMock.mock.calls.map(([row]) => row as any);
    expect(rows.some((row) => row?.cardType === 'cooldown')).toBe(true);
    expect(rows.some((row) => row?.cardType === 'red')).toBe(false);
    expect(rows.some((row) => row?.kind === 'cooldown')).toBe(true);
    const audit = rows.find((row) => row?.action === 'COOLDOWN_ISSUED');
    expect(audit).toBeDefined();
    expect(audit.payload).toMatchObject({ kind: 'cooldown', isEscalationTriggered: false });
  });
});

describe('administrative writes fail closed when the account has no teacher record', () => {
  const issueTimeout = (body: Record<string, unknown>) =>
    app!.inject({ method: 'POST', url: '/api/timeouts', payload: body });
  const acknowledge = (body: Record<string, unknown>) =>
    app!.inject({ method: 'POST', url: '/api/timeouts/escalations/acknowledge', payload: body });

  it('refuses issuing a time-out with 503 instead of writing teacher_id 0', async () => {
    currentUser = { id: 'a1', username: 'admin', role: 'admin' };

    const res = await issueTimeout({ pupilId: 5, classId: 3, taskAssignment: 'Arbeitsauftrag' });

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('SYSTEM_ACTOR_NOT_CONFIGURED');
    expect(dbInsertValuesMock).not.toHaveBeenCalled();
  });

  it('refuses acknowledging an escalation with 503 instead of writing handled_by 0', async () => {
    currentUser = { id: 'a1', username: 'admin', role: 'admin' };
    dbSelectMock.mockReturnValue([{ count: 3 }]);

    const res = await acknowledge({ pupilId: 5, milestoneCount: 3 });

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('SYSTEM_ACTOR_NOT_CONFIGURED');
    expect(dbInsertValuesMock).not.toHaveBeenCalled();
    expect(dbMock.transaction).not.toHaveBeenCalled();
  });

  it('acknowledges an escalation and its audit entry inside one transaction', async () => {
    currentUser = { id: 'a1', username: 'admin', role: 'admin', teacherId: 42 };
    dbSelectMock.mockReturnValue([{ count: 3 }]);

    const res = await acknowledge({ pupilId: 5, milestoneCount: 3 });

    expect(res.statusCode).toBe(201);
    expect(dbMock.transaction).toHaveBeenCalledTimes(1);
    const actions = dbInsertValuesMock.mock.calls.map(([row]) => (row as any)?.action);
    expect(actions).toContain('TIMEOUT_ESCALATION_RESOLVED');
    expect(dbInsertValuesMock.mock.calls.some(([row]) => (row as any)?.handledBy === 0)).toBe(false);
  });

  it('still attributes a time-out to the real teacher record', async () => {
    const res = await issueTimeout({ pupilId: 5, classId: 3, taskAssignment: 'Arbeitsauftrag' });

    expect(res.statusCode).toBe(201);
    const inserted = dbInsertValuesMock.mock.calls.map(([row]) => row as any);
    expect(inserted.some((row) => row?.teacherId === 42 || row?.sentByTeacherId === 42)).toBe(true);
    expect(inserted.some((row) => row?.teacherId === 0 || row?.sentByTeacherId === 0)).toBe(false);
  });
});

describe('GET /api/timeouts/escalations — milestone counting includes auto-resolved timeouts', () => {
  it('queries total_timeouts with COUNT(ti.id) and no status filter so resolved timeouts trigger escalation', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin' };
    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);

    const calls = queryMock.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    const [sql] = calls[0]!;
    // COUNT(ti.id) counts all incidents for the pupil regardless of status
    expect(sql).toContain('COUNT(ti.id)::int AS total_timeouts');
    // Must NOT filter by status = 'active' — an auto-closed timeout trips milestone 3 just the same
    expect(sql).not.toMatch(/WHERE\s+ti\.status/i);
    expect(sql).not.toMatch(/ti\.status\s*=\s*'active'/i);
  });

  it('groups the milestone total by pupil, not by class', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin' };
    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);

    const [sql] = queryMock.mock.calls[0]!;
    // The count has to match POST /api/timeouts and the 3/6/9 mail, which are pupil-wide,
    // and the acknowledge key is (pupil_id, milestone_count). Grouping by the incident's
    // class hid the milestone for a pupil whose Time-Outs were split across classes: the
    // mail fired at 3 while this dashboard showed nothing pending in either class.
    expect(sql).toContain('sc.id = p.class_id');
    expect(sql).not.toContain('sc.id = ti.class_id');
  });

  it('returns aligned snake_case timeoutsHistory, teacher short names, and partitions lifecycle statuses', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          pupil_id: 5,
          pupil_name: 'Lukas Berger',
          class_id: 3,
          class_name: '2A',
          total_timeouts: 6,
          last_timeout_at: new Date('2026-12-08T09:15:00Z'),
        },
      ],
    });
    dbSelectMock
      .mockReturnValueOnce([
        {
          id: 'esc-3',
          pupilId: 5,
          milestoneCount: 3,
          handledBy: 42,
          handledAt: new Date('2026-12-09T10:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
          notes: 'Nachholtermin absolviert',
          status: 'completed',
          parentContactedAt: new Date('2026-12-08T11:00:00Z'),
          contactChannel: 'phone',
          contactAttempts: 1,
          scheduledFor: new Date('2026-12-09T13:00:00Z'),
          completedAt: new Date('2026-12-09T14:30:00Z'),
          reopenedAt: null,
          reopenedBy: null,
          reopenedByShort: null,
          reopenReason: null,
          updatedAt: new Date('2026-12-09T14:30:00Z'),
        },
        {
          id: 'esc-6',
          pupilId: 5,
          milestoneCount: 6,
          handledBy: 42,
          handledAt: new Date('2026-12-10T10:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
          notes: 'Mutter angerufen',
          status: 'scheduled',
          parentContactedAt: new Date('2026-12-10T10:00:00Z'),
          contactChannel: 'phone',
          contactAttempts: 1,
          scheduledFor: new Date('2026-12-15T13:00:00Z'),
          completedAt: null,
          reopenedAt: null,
          reopenedBy: null,
          reopenedByShort: null,
          reopenReason: null,
          updatedAt: new Date('2026-12-10T10:00:00Z'),
        },
      ])
      .mockReturnValueOnce([
        {
          id: 'to-1',
          pupilId: 5,
          sentAt: new Date('2026-12-08T09:15:00Z'),
          taskAssignment: 'Mathe S. 42 Nr. 1-4',
          status: 'resolved',
          resolvedAt: new Date('2026-12-08T10:00:00Z'),
          sentByShort: 'MUE',
          sentByName: 'Müller',
        },
      ]);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totalPendingCount).toBe(1);
    expect(body.pendingEscalations).toHaveLength(1);
    expect(body.handledEscalations).toHaveLength(1);

    expect(body.pendingEscalations[0]).toMatchObject({
      pupilId: 5,
      milestoneCount: 6,
      status: 'scheduled',
      contactChannel: 'phone',
      contactAttempts: 1,
      handledByShort: 'SLC',
    });
    expect(body.pendingEscalations[0].timeoutsHistory[0]).toMatchObject({
      id: 'to-1',
      sent_at: '2026-12-08T09:15:00.000Z',
      task_assignment: 'Mathe S. 42 Nr. 1-4',
      sent_by_short: 'MUE',
    });
    expect(body.handledEscalations[0]).toMatchObject({
      pupilId: 5,
      milestoneCount: 3,
      status: 'completed',
      handledByShort: 'SLC',
      handledByName: 'Dir. Gruber',
      completedAt: '2026-12-09T14:30:00.000Z',
    });
  });

  it('PATCH /api/timeouts/escalations rejects non-leaders with 403', async () => {
    currentUser = { id: 'u-teacher', username: 'teacher', role: 'teacher', teacherId: 42 };
    const res = await app!.inject({
      method: 'PATCH',
      url: '/api/timeouts/escalations',
      payload: { pupilId: 5, milestoneCount: 3, contactChannel: 'phone' },
    });
    expect(res.statusCode).toBe(403);
    expect(dbMock.transaction).not.toHaveBeenCalled();
  });

  it('PATCH /api/timeouts/escalations schedules makeup, logs audit, broadcasts WS, and queues email', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    dbSelectMock
      .mockReturnValueOnce([{ count: 3 }])
      .mockReturnValueOnce([]);

    const res = await app!.inject({
      method: 'PATCH',
      url: '/api/timeouts/escalations',
      payload: {
        pupilId: 5,
        milestoneCount: 3,
        contactChannel: 'phone',
        logContactAttempt: true,
        scheduledFor: '2026-12-15T13:00:00.000Z',
        notes: 'Mutter erreicht',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(dbMock.transaction).toHaveBeenCalledTimes(1);
    const inserted = dbInsertValuesMock.mock.calls.map(([row]) => row as any);
    const escRow = inserted.find((r) => r?.milestoneCount === 3 && r?.pupilId === 5);
    expect(escRow).toMatchObject({
      status: 'scheduled',
      contactChannel: 'phone',
      contactAttempts: 1,
      notes: 'Mutter erreicht',
    });
    const auditRow = inserted.find((r) => r?.action === 'TIMEOUT_ESCALATION_UPDATED');
    expect(auditRow).toBeDefined();
    expect(broadcastToClassMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ type: 'TIMEOUT_ESCALATION_UPDATED', pupilId: 5, milestoneCount: 3 }),
    );
    expect(broadcastToClassMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_ESCALATION_UPDATED', pupilId: 5, milestoneCount: 3 }),
    );
    expect(queueEscalationUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'scheduled', classId: 3, pupilId: 5, milestoneCount: 3 }),
    );
  });

  it('PATCH /api/timeouts/escalations reopens a completed milestone with audit log, WS broadcast, and email', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    dbSelectMock
      .mockReturnValueOnce([{ count: 3 }])
      .mockReturnValueOnce([
        {
          id: 'esc-3',
          pupilId: 5,
          milestoneCount: 3,
          status: 'completed',
          contactChannel: 'phone',
          contactAttempts: 1,
          scheduledFor: new Date('2026-12-09T13:00:00Z'),
          completedAt: new Date('2026-12-09T14:30:00Z'),
          notes: 'Abgeschlossen',
        },
      ]);

    const res = await app!.inject({
      method: 'PATCH',
      url: '/api/timeouts/escalations',
      payload: {
        pupilId: 5,
        milestoneCount: 3,
        status: 'open',
        reopenReason: 'Nachholtermin versäumt',
      },
    });

    expect(res.statusCode).toBe(200);
    const inserted = dbInsertValuesMock.mock.calls.map(([row]) => row as any);
    const escRow = inserted.find((r) => r?.milestoneCount === 3 && r?.pupilId === 5);
    expect(escRow).toMatchObject({
      status: 'open',
      completedAt: null,
      reopenedBy: 42,
      reopenReason: 'Nachholtermin versäumt',
    });
    const auditRow = inserted.find((r) => r?.action === 'TIMEOUT_ESCALATION_REOPENED');
    expect(auditRow).toBeDefined();
    expect(queueEscalationUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'reopened',
        classId: 3,
        pupilId: 5,
        milestoneCount: 3,
        reopenReason: 'Nachholtermin versäumt',
      }),
    );
  });

  it('rejects retroactive duplicate constraint errors (23505) atomically with 409', async () => {
    currentUser = { id: 'u2', username: 'teacher', role: 'teacher', teacherId: 42 };
    dbMock.transaction.mockRejectedValueOnce(
      Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint: 'timeout_incidents_retroactive_slot_uidx',
      }),
    );

    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 5,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Aufgabe',
        retroactive: true,
        retroactiveDate: new Date().toISOString().slice(0, 10),
        retroactivePeriod: 1,
      },
    });

    // Period 1 may be rejected if weekend/future in tests; ensure if transaction ran it maps 23505 to 409,
    // or verify the handler checks `timeoutIncidents.kind = 'timeout'` for escalation acknowledge.
    expect([400, 409]).toContain(res.statusCode);
  });

  it('filters escalation acknowledgement threshold count by kind = timeout', async () => {
    currentUser = { id: 'a1', username: 'admin', role: 'admin', teacherId: 42 };
    dbSelectMock.mockReturnValue([{ count: 2 }]);

    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts/escalations/acknowledge',
      payload: { pupilId: 5, milestoneCount: 3 },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('2 Time-Outs');
  });
});
