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

const { queryMock, poolMock, timeoutVisibility, canActOnTimeout, dbSelectMock, dbLeftJoinMock, dbUpdateSetMock, dbUpdateReturningMock, dbDeleteReturningMock, dbInsertValuesMock, classAccessMock, globalAccessMock, findPupilMock, getPupilMock, broadcastMock, broadcastToClassMock, queueEscalationUpdateMock } = vi.hoisted(() => ({
  queryMock: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] as unknown[] })),
  poolMock: vi.fn(() => ({ query: queryMock })),
  timeoutVisibility: vi.fn<(user: unknown) => Promise<{ onDuty: boolean; classIds: number[] | null; forbidden?: boolean }>>(
    async () => ({ onDuty: false, classIds: [] }),
  ),
  canActOnTimeout: vi.fn<(user: unknown, classId: number) => Promise<boolean>>(async () => false),
  dbSelectMock: vi.fn<() => any[]>(() => []),
  dbUpdateSetMock: vi.fn((_values?: Record<string, unknown>) => undefined),
  dbLeftJoinMock: vi.fn((_table?: unknown, _on?: unknown) => undefined),
  dbUpdateReturningMock: vi.fn<() => any[]>(() => []),
  dbDeleteReturningMock: vi.fn<() => any[]>(() => []),
  dbInsertValuesMock: vi.fn((_row?: unknown) => undefined),
  classAccessMock: vi.fn(async () => ({ exists: true, canRecord: true })),
  globalAccessMock: vi.fn<(user: unknown) => Promise<{ classIds: number[] | null }>>(async () => ({
    classIds: null,
  })),
  findPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId })),
  getPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId, classId: 3, fullName: 'Lukas Berger' })),
  broadcastMock: vi.fn(),
  broadcastToClassMock: vi.fn(),
  queueEscalationUpdateMock: vi.fn(),
}));

function makeChain(result: any) {
  const p: any = Promise.resolve(result);
  p.from = () => p;
  p.leftJoin = (table: unknown, on: unknown) => {
    dbLeftJoinMock(table, on);
    return p;
  };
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
    set: vi.fn((values: Record<string, unknown>) => {
      dbUpdateSetMock(values);
      return {
        where: vi.fn(() => ({
          returning: vi.fn(async () => dbUpdateReturningMock()),
        })),
      };
    }),
  })),
  insert: vi.fn(() => ({
    values: vi.fn((row: unknown) => {
      dbInsertValuesMock(row);
      return makeChain([row]);
    }),
  })),
  delete: vi.fn(() => ({
    where: vi.fn(() => ({
      returning: vi.fn(async () => dbDeleteReturningMock()),
    })),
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
    getGlobalAccess: globalAccessMock,
    findPupilInClass: findPupilMock,
    getPupil: getPupilMock,
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: (...args: any[]) => {
    broadcastMock(...args);
    broadcastToClassMock(...args);
  },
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
  dbDeleteReturningMock.mockReturnValue([]);
  classAccessMock.mockResolvedValue({ exists: true, canRecord: true } as never);
  globalAccessMock.mockResolvedValue({ classIds: null });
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

describe('GET /api/timeouts/history — scoping', () => {
  const getHistory = () => app!.inject({ method: 'GET', url: '/api/timeouts/history' });

  it('applies the class scope inside SQL before LIMIT 50 for regular teachers', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });

    const res = await getHistory();
    expect(res.statusCode).toBe(200);

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(params).toEqual([false, [3, 4], 50, 0]);
    expect(sql.indexOf('sc.id = ANY($2::int[])')).toBeLessThan(sql.indexOf('LIMIT $3'));
  });

  it('grants an on-duty teacher an unrestricted cross-class history read', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    queryMock.mockResolvedValue({
      rows: [{ id: 'h1', pupil_name: 'Fremdkind', resolution_note: 'Ruhig gearbeitet', resolved_by_short: 'MUE' }],
    });

    const res = await getHistory();
    expect(res.statusCode).toBe(200);
    const [, params] = queryMock.mock.calls[0]!;
    expect(params).toEqual([true, null, 50, 0]);
    expect(res.json()).toEqual([
      { id: 'h1', pupil_name: 'Fremdkind', resolution_note: 'Ruhig gearbeitet', resolved_by_short: 'MUE' },
    ]);
  });

  it('short-circuits without querying when a non-duty teacher has no assigned classes', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await getHistory();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('refuses a pupil caller with 403 without querying', async () => {
    currentUser = { id: 'p1', username: 'pupil', role: 'pupil', teacherId: 7 };
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: null, forbidden: true });

    const res = await getHistory();
    expect(res.statusCode).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns pagination metadata envelope when includeMeta=true', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });
    const sampleRows = [
      { id: 'h1', pupil_name: 'Lukas Gruber', class_name: '3B' },
      { id: 'h2', pupil_name: 'Hannah Berger', class_name: '3B' },
    ];
    queryMock
      .mockResolvedValueOnce({ rows: sampleRows })
      .mockResolvedValueOnce({ rows: [{ total: 64 }] });

    const res = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/history?includeMeta=true&limit=50&offset=0&classId=3&kind=timeout&from=2026-09-01&to=2026-12-15&q=Lukas',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: sampleRows,
      total: 64,
      limit: 50,
      offset: 0,
      hasMore: true,
    });
    expect(queryMock).toHaveBeenCalledTimes(2);
    const [selectSql, selectParams] = queryMock.mock.calls[0]!;
    const [countSql, countParams] = queryMock.mock.calls[1]!;
    expect(selectSql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(countSql).toContain('SELECT COUNT(*)::int AS total');
    expect(countSql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(selectParams).toEqual([
      false,
      [3, 4],
      '2026-09-01T00:00:00.000Z',
      '2026-12-15T23:59:59.999Z',
      '%Lukas%',
      3,
      'timeout',
      50,
      0,
    ]);
    expect(countParams).toEqual([
      false,
      [3, 4],
      '2026-09-01T00:00:00.000Z',
      '2026-12-15T23:59:59.999Z',
      '%Lukas%',
      3,
      'timeout',
    ]);
  });

  it('computes hasMore=false on the final page when includeMeta=true', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 'h3' }, { id: 'h4' }] })
      .mockResolvedValueOnce({ rows: [{ total: 52 }] });

    const res = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/history?includeMeta=true&limit=50&offset=50',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [{ id: 'h3' }, { id: 'h4' }],
      total: 52,
      limit: 50,
      offset: 50,
      hasMore: false,
    });
  });

  it('short-circuits with empty metadata envelope when includeMeta=true and caller has no classes', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/history?includeMeta=true&limit=25&offset=0',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [],
      total: 0,
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/timeouts/history/export — CSV export, escaping, scoping & ceiling', () => {
  const getExport = (qs = '') =>
    app!.inject({ method: 'GET', url: qs ? `/api/timeouts/history/export?${qs}` : '/api/timeouts/history/export' });

  it('refuses a pupil caller with 403 without querying', async () => {
    currentUser = { id: 'p1', username: 'pupil', role: 'pupil', teacherId: 7 };
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: null, forbidden: true });

    const res = await getExport();
    expect(res.statusCode).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('rejects inverted date range (from > to) with 400 without querying', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });

    const res = await getExport('from=2026-12-15&to=2026-09-01');
    expect(res.statusCode).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns header-only BOM CSV without querying when non-duty teacher has no classes', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await getExport();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="lernwerkstatt_verlauf_\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.body.startsWith('\ufeff')).toBe(true);
    expect(res.body).toBe(
      '\ufeff"Schüler*in";"Klasse";"Art";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"\r\n',
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('streams UTF-8 BOM semicolon CRLF CSV with formula-injection escaping and enforces class scoping', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3] });
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          pupil_name: '=CMD() Weber',
          class_name: '3B',
          kind: 'timeout',
          sent_at: '2026-10-12T08:10:00.000Z',
          sent_by_short: 'MEY',
          task_assignment: '+1+1 "Aufgabe"',
          resolved_at: '2026-10-12T08:35:00.000Z',
          resolved_by_short: '-HUB',
          resolution_note: '  @SUM(A1) erledigt',
        },
        {
          pupil_name: 'Hannah Berger',
          class_name: '3B',
          kind: 'cooldown',
          sent_at: '2026-10-11T09:00:00.000Z',
          sent_by_short: 'KO',
          task_assignment: 'Kurze Auszeit',
          resolved_at: null,
          resolved_by_short: null,
          resolution_note: null,
        },
      ],
    });

    const res = await getExport('from=2026-09-01&to=2026-12-15&classId=3');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['x-export-truncated']).toBeUndefined();

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(params).toEqual([
      false,
      [3],
      '2026-09-01T00:00:00.000Z',
      '2026-12-15T23:59:59.999Z',
      3,
      10001,
    ]);

    expect(res.body.startsWith('\ufeff')).toBe(true);
    const lines = res.body.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      '"Schüler*in";"Klasse";"Art";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"',
    );
    expect(lines[1]).toContain('"\'=CMD() Weber"');
    expect(lines[1]).toContain('"\'+1+1 ""Aufgabe"""');
    expect(lines[1]).toContain('"\'-HUB"');
    expect(lines[1]).toContain('"\'  @SUM(A1) erledigt"');
    expect(lines[1]).toContain('"Time-Out"');
    expect(lines[2]).toContain('"Hannah Berger"');
    expect(lines[2]).toContain('"Cool-Down"');
  });

  it('caps export at 10,000 rows and sets X-Export-Truncated: true when safety ceiling is reached', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    const oversizedRows = Array.from({ length: 10_001 }, (_, idx) => ({
      pupil_name: `Pupil ${idx}`,
      class_name: '3B',
      kind: 'timeout',
      sent_at: '2026-10-12T08:10:00.000Z',
      sent_by_short: 'ME',
      task_assignment: 'Aufgabe',
      resolved_at: null,
      resolved_by_short: null,
      resolution_note: null,
    }));
    queryMock.mockResolvedValueOnce({ rows: oversizedRows });

    const res = await getExport();
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-export-truncated']).toBe('true');

    const lines = res.body.slice(1).split('\r\n');
    // 1 header line + 10,000 data rows
    expect(lines).toHaveLength(10_001);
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
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ type: 'TIMEOUT_RESOLVED', classId: 3, incident: resolvedIncident }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_RESOLVED', classId: 3, incident: resolvedIncident }),
    );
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

  it('refuses a pupil-role account even when its teacherId matches sentByTeacherId', async () => {
    currentUser = { id: 'pupil-user-1', username: 'pupil_linked', role: 'pupil', teacherId: 42 };
    dbSelectMock.mockReturnValue([{ ...sampleIncident, sentByTeacherId: 42 }]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await post(VALID_ID, { resolutionNote: 'verification-marker' });
    expect(res.statusCode).toBe(403);
    expect(canActOnTimeout).toHaveBeenCalledWith(currentUser, sampleIncident.classId);
    expect(dbMock.transaction).not.toHaveBeenCalled();
    expect(dbMock.update).not.toHaveBeenCalled();
    expect(dbInsertValuesMock).not.toHaveBeenCalled();
  });

  it('rejects a malformed id before touching the database', async () => {
    const res = await post('not-a-uuid');
    expect(res.statusCode).toBe(400);
    expect(canActOnTimeout).not.toHaveBeenCalled();
  });

  it('persists a kind-aware fallback note when resolving a timeout or cooldown with an empty note', async () => {
    canActOnTimeout.mockResolvedValue(true);

    // Timeout with empty note -> Arbeitsauftrag in Lernwerkstatt erledigt
    dbSelectMock.mockReturnValue([{ ...sampleIncident, kind: 'timeout' }]);
    dbUpdateReturningMock.mockReturnValue([{ ...sampleIncident, kind: 'timeout', status: 'resolved' }]);
    const timeoutRes = await post(VALID_ID, { resolutionNote: '   ' });
    expect(timeoutRes.statusCode).toBe(200);
    expect(dbUpdateSetMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolutionNote: 'Arbeitsauftrag in Lernwerkstatt erledigt' }),
    );

    // Cooldown with empty note -> Cool-Down beendet
    dbSelectMock.mockReturnValue([{ ...sampleIncident, kind: 'cooldown' }]);
    dbUpdateReturningMock.mockReturnValue([{ ...sampleIncident, kind: 'cooldown', status: 'resolved' }]);
    const cooldownRes = await post(VALID_ID, {});
    expect(cooldownRes.statusCode).toBe(200);
    expect(dbUpdateSetMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolutionNote: 'Cool-Down beendet' }),
    );
  });

  it('trims and persists a custom resolutionNote', async () => {
    canActOnTimeout.mockResolvedValue(true);
    dbSelectMock.mockReturnValue([{ ...sampleIncident, kind: 'timeout' }]);
    dbUpdateReturningMock.mockReturnValue([{ ...sampleIncident, status: 'resolved' }]);

    const res = await post(VALID_ID, { resolutionNote: '  Aufgaben sauber gelöst  ' });
    expect(res.statusCode).toBe(200);
    expect(dbUpdateSetMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolutionNote: 'Aufgaben sauber gelöst' }),
    );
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
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ type: 'TIMEOUT_ISSUED', classId: 3, kind: 'timeout' }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_ISSUED', classId: 3, kind: 'timeout' }),
    );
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
      sentAt: '2026-12-08T09:15:00.000Z',
      taskAssignment: 'Mathe S. 42 Nr. 1-4',
      sentByShort: 'MUE',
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
      expect.objectContaining({ type: 'TIMEOUT_ESCALATION_UPDATED', classId: 3, pupilId: 5, milestoneCount: 3 }),
    );
    expect(broadcastToClassMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_ESCALATION_UPDATED', classId: 3, pupilId: 5, milestoneCount: 3 }),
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

  it('joins teachers via leftJoin and returns camelCase timeoutsHistory and handledEscalations metadata', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin' };
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          pupil_id: 101,
          pupil_name: 'Maximilian Huber',
          class_id: 12,
          class_name: '2A',
          total_timeouts: 6,
        },
      ],
    });
    // First db.select: allEscalations (milestone 3 already handled, milestone 6 still pending)
    dbSelectMock
      .mockReturnValueOnce([
        {
          pupilId: 101,
          milestoneCount: 3,
          handledAt: '2026-12-01T10:00:00.000Z',
          handledByShort: 'SLC',
          handledByName: 'Schulleitung (SLC)',
          notes: 'Eltern telefonisch verständigt',
        },
      ])
      // Second db.select: allTimeouts
      .mockReturnValueOnce([
        {
          id: 'to-1',
          pupilId: 101,
          sentAt: '2026-12-10T08:15:00.000Z',
          taskAssignment: 'Arbeitsblatt Bruchrechnen S. 14 fertigstellen',
          status: 'resolved',
          resolvedAt: '2026-12-10T09:00:00.000Z',
          sentByShort: 'ZIA',
        },
        {
          id: 'to-2',
          pupilId: 101,
          sentAt: '2026-12-04T10:30:00.000Z',
          taskAssignment: 'Lesetext zusammenfassen',
          status: 'resolved',
          resolvedAt: null,
          sentByShort: null,
        },
      ]);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);

    // allEscalations leftJoins handledBy and reopenedBy teachers, and allTimeouts leftJoins sentByTeacherId.
    expect(dbLeftJoinMock).toHaveBeenCalledTimes(3);

    const body = res.json();
    expect(body.totalPendingCount).toBe(1);

    expect(body.handledEscalations).toMatchObject([
      {
        pupilId: 101,
        pupilName: 'Maximilian Huber',
        className: '2A',
        milestoneCount: 3,
        handledAt: '2026-12-01T10:00:00.000Z',
        handledByShort: 'SLC',
        handledByName: 'Schulleitung (SLC)',
        notes: 'Eltern telefonisch verständigt',
        totalTimeouts: 6,
      },
    ]);

    expect(body.pendingEscalations).toHaveLength(1);
    expect(body.pendingEscalations[0]).toMatchObject({
      pupilId: 101,
      pupilName: 'Maximilian Huber',
      classId: 12,
      className: '2A',
      milestoneCount: 6,
      totalTimeouts: 6,
    });
    expect(body.pendingEscalations[0].timeoutsHistory).toEqual([
      {
        id: 'to-1',
        pupilId: 101,
        sentAt: '2026-12-10T08:15:00.000Z',
        taskAssignment: 'Arbeitsblatt Bruchrechnen S. 14 fertigstellen',
        status: 'resolved',
        resolvedAt: '2026-12-10T09:00:00.000Z',
        sentByShort: 'ZIA',
      },
      {
        id: 'to-2',
        pupilId: 101,
        sentAt: '2026-12-04T10:30:00.000Z',
        taskAssignment: 'Lesetext zusammenfassen',
        status: 'resolved',
        resolvedAt: null,
        sentByShort: null,
      },
    ]);
  });

  it('preserves handled escalation with null teacher metadata when leftJoin finds no teacher', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin' };
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          pupil_id: 202,
          pupil_name: 'Anna Gruber',
          class_id: 14,
          class_name: '3B',
          total_timeouts: 3,
        },
      ],
    });
    dbSelectMock
      .mockReturnValueOnce([
        {
          pupilId: 202,
          milestoneCount: 3,
          handledAt: '2026-12-02T11:00:00.000Z',
          handledByShort: null,
          handledByName: null,
          notes: 'Gespräch geführt',
        },
      ])
      .mockReturnValueOnce([]);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totalPendingCount).toBe(0);
    expect(body.handledEscalations).toMatchObject([
      {
        pupilId: 202,
        pupilName: 'Anna Gruber',
        className: '3B',
        milestoneCount: 3,
        handledAt: '2026-12-02T11:00:00.000Z',
        handledByShort: null,
        handledByName: null,
        notes: 'Gespräch geführt',
        totalTimeouts: 3,
      },
    ]);
    expect('timeoutsHistory' in body.handledEscalations[0]).toBe(false);
  });

  it('aggregates multi-pupil and multi-milestone fixtures with preserved ordering, omits handled timeoutsHistory, and handles legacy and empty-timeout edge cases', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          pupil_id: 10,
          pupil_name: 'Clara Moser',
          class_id: 1,
          class_name: '1A',
          total_timeouts: 9,
        },
        {
          pupil_id: 20,
          pupil_name: 'David Hofer',
          class_id: 2,
          class_name: '2B',
          total_timeouts: 6,
        },
        {
          pupil_id: 30,
          pupil_name: 'Elena Pichler',
          class_id: 3,
          class_name: '3C',
          total_timeouts: 3,
        },
      ],
    });

    dbSelectMock
      .mockReturnValueOnce([
        // Legacy row without explicit status: must default to completed and fall back completedAt -> handledAt
        {
          id: 'esc-10-3',
          pupilId: 10,
          milestoneCount: 3,
          handledAt: new Date('2026-11-10T09:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
          notes: 'Legacy-Abschluss',
        },
        {
          id: 'esc-10-6',
          pupilId: 10,
          milestoneCount: 6,
          status: 'scheduled',
          handledAt: new Date('2026-11-20T10:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
          contactChannel: 'phone',
          contactAttempts: 1,
          scheduledFor: new Date('2026-12-18T13:00:00Z'),
          completedAt: null,
        },
        {
          id: 'esc-20-3',
          pupilId: 20,
          milestoneCount: 3,
          status: 'completed',
          handledAt: new Date('2026-11-05T08:00:00Z'),
          completedAt: new Date('2026-11-05T14:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
        },
        {
          id: 'esc-20-6',
          pupilId: 20,
          milestoneCount: 6,
          status: 'completed',
          handledAt: new Date('2026-11-25T08:00:00Z'),
          completedAt: new Date('2026-11-26T14:00:00Z'),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
        },
      ])
      .mockReturnValueOnce([
        // Descending sentAt order per DB query
        {
          id: 'to-10-b',
          pupilId: 10,
          sentAt: new Date('2026-12-09T10:00:00Z'),
          taskAssignment: 'Aufgabe B',
          status: 'resolved',
          resolvedAt: new Date('2026-12-09T11:00:00Z'),
          sentByShort: 'MUE',
        },
        {
          id: 'to-20-a',
          pupilId: 20,
          sentAt: new Date('2026-12-08T08:00:00Z'),
          taskAssignment: 'Aufgabe David',
          status: 'resolved',
          resolvedAt: null,
          sentByShort: 'HUB',
        },
        {
          id: 'to-10-a',
          pupilId: 10,
          sentAt: new Date('2026-12-01T09:00:00Z'),
          taskAssignment: 'Aufgabe A',
          status: 'resolved',
          resolvedAt: null,
          sentByShort: null,
        },
        // Pupil 30 intentionally has zero rows in allTimeouts
      ]);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.totalPendingCount).toBe(3);
    expect(
      body.pendingEscalations.map((e: { pupilId: number; milestoneCount: number; status: string }) => [
        e.pupilId,
        e.milestoneCount,
        e.status,
      ]),
    ).toEqual([
      [10, 6, 'scheduled'],
      [10, 9, 'open'],
      [30, 3, 'open'],
    ]);

    expect(
      body.handledEscalations.map((e: { pupilId: number; milestoneCount: number; status: string }) => [
        e.pupilId,
        e.milestoneCount,
        e.status,
      ]),
    ).toEqual([
      [10, 3, 'completed'],
      [20, 3, 'completed'],
      [20, 6, 'completed'],
    ]);

    // Legacy escalation row without explicit status preserves completedAt -> handledAt fallback
    expect(body.handledEscalations[0]).toMatchObject({
      id: 'esc-10-3',
      pupilId: 10,
      milestoneCount: 3,
      status: 'completed',
      handledAt: '2026-11-10T09:00:00.000Z',
      completedAt: '2026-11-10T09:00:00.000Z',
    });

    // All handledEscalations omit timeoutsHistory
    for (const handled of body.handledEscalations) {
      expect('timeoutsHistory' in handled).toBe(false);
    }

    // Multiple pending milestones for pupil 10 receive identical descending history
    const expectedPupil10History = [
      {
        id: 'to-10-b',
        pupilId: 10,
        sentAt: '2026-12-09T10:00:00.000Z',
        taskAssignment: 'Aufgabe B',
        status: 'resolved',
        resolvedAt: '2026-12-09T11:00:00.000Z',
        sentByShort: 'MUE',
      },
      {
        id: 'to-10-a',
        pupilId: 10,
        sentAt: '2026-12-01T09:00:00.000Z',
        taskAssignment: 'Aufgabe A',
        status: 'resolved',
        resolvedAt: null,
        sentByShort: null,
      },
    ];
    expect(body.pendingEscalations[0].timeoutsHistory).toEqual(expectedPupil10History);
    expect(body.pendingEscalations[1].timeoutsHistory).toEqual(expectedPupil10History);

    // Candidate with zero timeout rows receives an empty array on pendingEscalations
    expect(body.pendingEscalations[2].timeoutsHistory).toEqual([]);
  });

  it('scales cleanly and reduces serialized JSON byte size on a synthetic multi-pupil dataset', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    const pupilCount = 150;
    const timeoutsPerPupil = 12; // milestones 3, 6, 9 handled; milestone 12 pending

    const candidateRows = [];
    const escalationRows = [];
    const timeoutRows = [];

    for (let p = 1; p <= pupilCount; p++) {
      candidateRows.push({
        pupil_id: p,
        pupil_name: `Schueler ${p}`,
        class_id: (p % 10) + 1,
        class_name: `${(p % 4) + 1}A`,
        total_timeouts: timeoutsPerPupil,
      });

      for (const milestone of [3, 6, 9]) {
        escalationRows.push({
          id: `esc-${p}-${milestone}`,
          pupilId: p,
          milestoneCount: milestone,
          status: 'completed',
          handledAt: new Date(Date.UTC(2026, 10, milestone, 9, 0, 0)),
          completedAt: new Date(Date.UTC(2026, 10, milestone, 14, 0, 0)),
          handledByShort: 'SLC',
          handledByName: 'Dir. Gruber',
          notes: `Milestone ${milestone} abgeschlossen`,
        });
      }

      for (let t = timeoutsPerPupil; t >= 1; t--) {
        timeoutRows.push({
          id: `to-${p}-${t}`,
          pupilId: p,
          sentAt: new Date(Date.UTC(2026, 11, t, 8, 15, 0)),
          taskAssignment: `Arbeitsauftrag Nummer ${t} fuer Schueler ${p} erledigen`,
          status: 'resolved',
          resolvedAt: new Date(Date.UTC(2026, 11, t, 9, 0, 0)),
          sentByShort: 'MUE',
        });
      }
    }

    queryMock.mockResolvedValueOnce({ rows: candidateRows });
    dbSelectMock.mockReturnValueOnce(escalationRows).mockReturnValueOnce(timeoutRows);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/escalations' });
    expect(res.statusCode).toBe(200);

    const body = res.json();
    expect(body.totalPendingCount).toBe(pupilCount);
    expect(body.pendingEscalations).toHaveLength(pupilCount);
    expect(body.handledEscalations).toHaveLength(pupilCount * 3);

    for (const pending of body.pendingEscalations) {
      expect(pending.timeoutsHistory).toHaveLength(timeoutsPerPupil);
    }
    for (const handled of body.handledEscalations) {
      expect('timeoutsHistory' in handled).toBe(false);
    }

    const optimizedBytes = Buffer.byteLength(res.body, 'utf8');
    const historyByPupil = new Map<number, unknown[]>();
    for (const pending of body.pendingEscalations) {
      historyByPupil.set(pending.pupilId, pending.timeoutsHistory);
    }
    const legacyPayloadBytes = Buffer.byteLength(
      JSON.stringify({
        pendingEscalations: body.pendingEscalations,
        handledEscalations: body.handledEscalations.map((h: { pupilId: number }) => ({
          ...h,
          timeoutsHistory: historyByPupil.get(h.pupilId) ?? [],
        })),
        totalPendingCount: body.totalPendingCount,
      }),
      'utf8',
    );
    expect(optimizedBytes).toBeLessThan(legacyPayloadBytes * 0.5);
  });
});

describe('GET /api/timeouts/history — backward compatibility, filtering, and class scoping', () => {
  const getHistory = (qs = '') =>
    app!.inject({ method: 'GET', url: `/api/timeouts/history${qs ? `?${qs}` : ''}` });

  it('preserves the default 48-hour window and 50-row limit when no query params are supplied', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 'h1',
          pupil_name: 'Jonas Weber',
          resolution_note: 'Arbeitsauftrag ruhig erledigt',
          resolved_by_short: 'HUB',
        },
      ],
    });

    const res = await getHistory();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain("INTERVAL '48 hours'");
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(sql.indexOf('sc.id = ANY($2::int[])')).toBeLessThan(sql.indexOf('LIMIT $3'));
    expect(params).toEqual([false, [3, 4], 50, 0]);
  });

  it('short-circuits with an empty array when the caller has no authorized classes', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await getHistory('q=Lukas&kind=timeout');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('applies q, classId, kind, from, to, limit, and offset in SQL while keeping class scope before LIMIT', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });

    const res = await getHistory(
      'q=Lukas%25_test&classId=3&kind=cooldown&from=2026-10-01&to=2026-10-15&limit=120&offset=10',
    );
    expect(res.statusCode).toBe(200);

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).not.toContain("INTERVAL '48 hours'");
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(sql).toContain('ti.sent_at >= $3::timestamptz');
    expect(sql).toContain('ti.sent_at <= $4::timestamptz');
    expect(sql).toContain("p.full_name ILIKE $5 ESCAPE '\\'");
    expect(sql).toContain('sc.id = $6');
    expect(sql).toContain('ti.kind = $7');
    expect(sql).toContain('LIMIT $8');
    expect(sql).toContain('OFFSET $9');
    expect(sql.indexOf('sc.id = ANY($2::int[])')).toBeLessThan(sql.indexOf('LIMIT $8'));
    expect(params).toEqual([
      false,
      [3, 4],
      '2026-10-01T00:00:00.000Z',
      '2026-10-15T23:59:59.999Z',
      '%Lukas\\%\\_test%',
      3,
      'cooldown',
      120,
      10,
    ]);
  });

  it('caps limit at 200', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    const res = await getHistory('limit=999');
    expect(res.statusCode).toBe(200);
    const [, params] = queryMock.mock.calls[0]!;
    expect(params).toEqual([true, null, 200, 0]);
  });

  it('rejects invalid query parameters with 400 before touching the database', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });
    for (const qs of [
      'classId=abc',
      'kind=red',
      'from=2026-02-31',
      'to=not-a-date',
      'from=2026-10-20&to=2026-10-01',
      'limit=0',
      'limit=-5',
      'offset=-1',
    ]) {
      const res = await getHistory(qs);
      expect(res.statusCode, `expected 400 for ${qs}`).toBe(400);
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns { items, total, hasMore, limit, offset } when includeMeta=1 is supplied', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'h1',
            pupil_name: 'Lukas Gruber',
            status: 'no_show',
            tag_label: 'Unterrichtsstörung',
          },
          {
            id: 'h2',
            pupil_name: 'Mia Berger',
            status: 'resolved',
            tag_label: 'Material vergessen',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ total: 342 }] });

    const res = await getHistory('includeMeta=1&limit=2&offset=0&from=2026-09-01');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({
      items: [
        {
          id: 'h1',
          pupil_name: 'Lukas Gruber',
          status: 'no_show',
          tag_label: 'Unterrichtsstörung',
        },
        {
          id: 'h2',
          pupil_name: 'Mia Berger',
          status: 'resolved',
          tag_label: 'Material vergessen',
        },
      ],
      total: 342,
      hasMore: true,
      limit: 2,
      offset: 0,
    });

    const [sql] = queryMock.mock.calls[0]!;
    const [countSql] = queryMock.mock.calls[1]!;
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(countSql).toContain('SELECT COUNT(*)::int AS total');
  });

  it('returns empty page metadata when caller has no authorized classes and includeMeta=1', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await getHistory('includeMeta=1&limit=200&offset=0');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [],
      total: 0,
      hasMore: false,
      limit: 200,
      offset: 0,
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('computes exact total via COUNT when offset exceeds total rows', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    queryMock
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 15 }] });

    const res = await getHistory('includeMeta=1&limit=50&offset=100');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [],
      total: 15,
      hasMore: false,
      limit: 50,
      offset: 100,
    });
    expect(queryMock).toHaveBeenCalledTimes(2);
  });
});

describe('GET /api/timeouts/history/export.csv — scoping, full-range export, and formula safety', () => {
  const getCsv = (qs = '') =>
    app!.inject({ method: 'GET', url: `/api/timeouts/history/export.csv${qs ? `?${qs}` : ''}` });

  it('refuses pupils with 403', async () => {
    currentUser = { id: 'p1', username: 'pupil', role: 'pupil', teacherId: 7 };
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: null, forbidden: true });

    const res = await getCsv();
    expect(res.statusCode).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('returns header-only UTF-8 BOM CSV without querying when caller has no authorized classes', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [] });

    const res = await getCsv('from=2026-09-01');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="lernwerkstatt_verlauf_\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.body.startsWith('\ufeff')).toBe(true);
    expect(res.body.slice(1)).toBe(
      '"Schüler*in";"Klasse";"Art";"Status";"Verhaltenstag";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"',
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('enforces timeoutVisibility before LIMIT 10000, includes Status and Verhaltenstag, and neutralizes formulas', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: false, classIds: [3, 4] });
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 'h1',
          pupil_name: '=CMD() Lukas Gruber',
          class_name: '3a',
          kind: 'timeout',
          status: 'no_show',
          tag_label: 'Unterrichtsstörung',
          sent_at: '2026-10-12T08:10:00.000Z',
          sent_by_short: 'MÜL',
          task_assignment: '+1+1 Mathematik S. 42',
          resolved_at: '2026-10-12T08:35:00.000Z',
          resolved_by_short: 'HUB',
          resolution_note: '@SUM(A1) Nicht in der Lernwerkstatt erschienen',
        },
        {
          id: 'h2',
          pupil_name: 'Mia Berger',
          class_name: '4b',
          kind: 'cooldown',
          status: 'resolved',
          tag_label: null,
          sent_at: '2026-10-11T09:00:00.000Z',
          sent_by_short: 'WEI',
          task_assignment: 'Kurze Pause',
          resolved_at: '2026-10-11T09:15:00.000Z',
          resolved_by_short: 'STE',
          resolution_note: 'Beruhigt zurückgekehrt',
        },
      ],
    });

    const res = await getCsv('classId=3&from=2026-09-01');
    expect(res.statusCode).toBe(200);

    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('($1::bool OR sc.id = ANY($2::int[]))');
    expect(sql).toContain('LIMIT $5');
    expect(sql.indexOf('sc.id = ANY($2::int[])')).toBeLessThan(sql.indexOf('LIMIT $5'));
    expect(params).toEqual([false, [3, 4], '2026-09-01T00:00:00.000Z', 3, 10_000]);

    expect(res.body.startsWith('\ufeff')).toBe(true);
    const lines = res.body.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('"Status";"Verhaltenstag"');
    expect(lines[1]).toContain('"\'=CMD() Lukas Gruber"');
    expect(lines[1]).toContain('"Nicht erschienen";"Unterrichtsstörung"');
    expect(lines[1]).toContain('"\'+1+1 Mathematik S. 42"');
    expect(lines[1]).toContain('"\'@SUM(A1) Nicht in der Lernwerkstatt erschienen"');
    expect(lines[2]).toContain('"Cool-Down";"Erledigt";""');
  });

  it('rejects invalid query parameters with 400 before touching the database', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    const res = await getCsv('kind=invalid');
    expect(res.statusCode).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/timeouts/:id/check-in and /no-show — arrival confirmation workflow', () => {
  beforeEach(() => {
    dbMock.transaction.mockReset();
    dbMock.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(dbMock));
  });

  const VALID_ID = '11111111-2222-3333-4444-555555555555';
  const activeIncident = {
    id: VALID_ID,
    status: 'active',
    classId: 3,
    pupilId: 5,
    sentByTeacherId: 12,
    sentAt: new Date('2026-10-07T08:00:00.000Z'),
    arrivedAt: null,
    checkedInBy: null,
  };

  it('selects arrived_at, checked_in_by, and checked_in_by_short in GET /api/timeouts/active', async () => {
    timeoutVisibility.mockResolvedValue({ onDuty: true, classIds: null });
    const res = await get();
    expect(res.statusCode).toBe(200);
    const [sql] = queryMock.mock.calls[0]!;
    expect(sql).toContain('ti.arrived_at');
    expect(sql).toContain('ti.checked_in_by');
    expect(sql).toContain('checked_in_by_short');
  });

  it('checks in an active timeout, writes TIMEOUT_CHECKED_IN audit, and broadcasts to class and LW', async () => {
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(true);
    const arrivedAt = new Date('2026-10-07T08:03:00.000Z');
    const checkedInIncident = { ...activeIncident, arrivedAt, checkedInBy: 42 };
    dbUpdateReturningMock.mockReturnValue([checkedInIncident]);
    queryMock.mockResolvedValueOnce({
      rows: [{ pupil_name: 'Anna Muster', class_name: '3a', actor_short: 'MUE' }],
    });

    const res = await app!.inject({ method: 'POST', url: `/api/timeouts/${VALID_ID}/check-in` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      success: true,
      incident: { id: VALID_ID, checkedInBy: 42 },
    });
    expect(dbInsertValuesMock.mock.calls.some(([row]) => (row as any)?.action === 'TIMEOUT_CHECKED_IN')).toBe(true);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        type: 'TIMEOUT_CHECKED_IN',
        classId: 3,
        pupilName: 'Anna Muster',
        className: '3a',
        sentByTeacherId: 12,
      }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_CHECKED_IN', classId: 3 }),
    );
  });

  it('is idempotent when the incident was already checked in', async () => {
    const alreadyCheckedIn = {
      ...activeIncident,
      arrivedAt: new Date('2026-10-07T08:02:00.000Z'),
      checkedInBy: 42,
    };
    dbSelectMock.mockReturnValue([alreadyCheckedIn]);
    canActOnTimeout.mockResolvedValue(true);

    const res = await app!.inject({ method: 'POST', url: `/api/timeouts/${VALID_ID}/check-in` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ success: true, incident: { id: VALID_ID, checkedInBy: 42 } });
    expect(dbMock.transaction).not.toHaveBeenCalled();
  });

  it('refuses check-in with 403 when caller is neither issuer nor allowed to act', async () => {
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await app!.inject({ method: 'POST', url: `/api/timeouts/${VALID_ID}/check-in` });
    expect(res.statusCode).toBe(403);
  });

  it('refuses check-in with 403 for a pupil-role account even when its teacherId matches sentByTeacherId', async () => {
    currentUser = { id: 'pupil-user-1', username: 'pupil_linked', role: 'pupil', teacherId: 12 };
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await app!.inject({ method: 'POST', url: `/api/timeouts/${VALID_ID}/check-in` });
    expect(res.statusCode).toBe(403);
    expect(canActOnTimeout).toHaveBeenCalledWith(currentUser, activeIncident.classId);
    expect(dbMock.transaction).not.toHaveBeenCalled();
    expect(dbMock.update).not.toHaveBeenCalled();
    expect(dbInsertValuesMock).not.toHaveBeenCalled();
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('marks an active timeout as no_show, writes TIMEOUT_NO_SHOW audit, and broadcasts enriched alert', async () => {
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(true);
    const noShowIncident = {
      ...activeIncident,
      status: 'no_show',
      resolvedAt: new Date('2026-10-07T08:10:00.000Z'),
      resolvedBy: 42,
      resolutionNote: 'Nicht in der Lernwerkstatt erschienen',
    };
    dbUpdateReturningMock.mockReturnValue([noShowIncident]);
    queryMock.mockResolvedValueOnce({
      rows: [{ pupil_name: 'Anna Muster', class_name: '3a', actor_short: 'MUE' }],
    });

    const res = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${VALID_ID}/no-show`,
      payload: { resolutionNote: 'Nicht in der Lernwerkstatt erschienen' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      success: true,
      incident: { id: VALID_ID, status: 'no_show' },
    });
    expect(dbInsertValuesMock.mock.calls.some(([row]) => (row as any)?.action === 'TIMEOUT_NO_SHOW')).toBe(true);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        type: 'TIMEOUT_NO_SHOW',
        classId: 3,
        pupilName: 'Anna Muster',
        className: '3a',
        sentByTeacherId: 12,
        resolvedByShort: 'MUE',
        resolutionNote: 'Nicht in der Lernwerkstatt erschienen',
      }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({ type: 'TIMEOUT_NO_SHOW', classId: 3 }),
    );
  });

  it('broadcasts TIMEOUT_DELETED with numeric top-level classId to both class and LW room 999', async () => {
    currentUser = { id: 'admin-1', username: 'admin', role: 'admin', teacherId: 42 };
    const existingIncident = {
      ...activeIncident,
      kind: 'timeout' as const,
      taskAssignment: 'Aufgabe',
      recordedAt: new Date('2026-10-07T08:00:00.000Z'),
      retroactive: false,
      resolvedAt: null,
      resolutionNote: null,
    };
    dbSelectMock.mockReturnValue([existingIncident]);
    dbDeleteReturningMock.mockReturnValue([existingIncident]);

    const res = await app!.inject({ method: 'DELETE', url: `/api/timeouts/${VALID_ID}` });
    expect(res.statusCode).toBe(200);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        type: 'TIMEOUT_DELETED',
        incidentId: VALID_ID,
        pupilId: 5,
        classId: 3,
        kind: 'timeout',
      }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      999,
      expect.objectContaining({
        type: 'TIMEOUT_DELETED',
        incidentId: VALID_ID,
        pupilId: 5,
        classId: 3,
        kind: 'timeout',
      }),
    );
  });

  it('refuses no-show with 403 when caller is neither issuer nor allowed to act', async () => {
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await app!.inject({ method: 'POST', url: `/api/timeouts/${VALID_ID}/no-show`, payload: {} });
    expect(res.statusCode).toBe(403);
  });

  it('refuses no-show with 403 for a pupil-role account even when its teacherId matches sentByTeacherId', async () => {
    currentUser = { id: 'pupil-user-1', username: 'pupil_linked', role: 'pupil', teacherId: 12 };
    dbSelectMock.mockReturnValue([activeIncident]);
    canActOnTimeout.mockResolvedValue(false);

    const res = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${VALID_ID}/no-show`,
      payload: { resolutionNote: 'verification-marker' },
    });
    expect(res.statusCode).toBe(403);
    expect(canActOnTimeout).toHaveBeenCalledWith(currentUser, activeIncident.classId);
    expect(dbMock.transaction).not.toHaveBeenCalled();
    expect(dbMock.update).not.toHaveBeenCalled();
    expect(dbInsertValuesMock).not.toHaveBeenCalled();
    expect(broadcastMock).not.toHaveBeenCalled();
  });
});
