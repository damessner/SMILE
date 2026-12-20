import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * The class roster endpoint is what BeobachtungsGrid renders from, and it is
 * also where the rubric thresholds reach the client. They are read from
 * `server/src/config.ts` (validated there) rather than from the seeded
 * `assessmentRubrics.gradeBoundaries` row, which is written once and would go
 * stale the moment an env var changes.
 */
const classState = vi.hoisted(() => ({
  round: null as { id: string; isLocked: boolean } | null,
  classLockRow: { isLocked: false } as { isLocked: boolean },
  finalRanks: [] as Array<Record<string, unknown>>,
  pupils: [] as Array<Record<string, unknown>>,
  evaluations: [] as Array<Record<string, unknown>>,
  evaluationItems: [] as Array<Record<string, unknown>>,
  behaviorCards: [] as Array<Record<string, unknown>>,
  pupilSubjectTeachers: [] as Array<Record<string, unknown>>,
  schoolClassName: null as string | null,
  schoolClasses: [] as Array<{
    id: number;
    name: string;
    grade: number;
    headTeacher1: string | null;
    headTeacher2: string | null;
  }>,
  teachers: [] as Array<{ id: number; shortName: string; fullName: string; active: boolean }>,
  teachingAssignments: [] as Array<{
    id: number;
    teacherId: number;
    classId: number;
    subjectCode: string;
    subjectName: string;
  }>,
  /** Timetable rows the raw SQL path hands back; empty is the normal case. */
  hoursRows: [] as Array<Record<string, unknown>>,
  /** Optional error thrown by the timetable pool query to test fallback isolation. */
  hoursError: null as Error | null,
  access: null as Record<string, unknown> | null,
  useRealGuards: false,
  selectTables: [] as string[],
  schoolClassWhereParams: [] as unknown[][],
  poolQueryCount: 0,
}));

// Only the decision inputs are mocked: who the caller is, and what each table
// holds. Everything else the route does stays a real code path.
vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: vi.fn(async (user, classId: number) =>
      classState.useRealGuards ? actual.getClassAccess(user, classId) : (classState.access as never),
    ),
  };
});

vi.mock('../db/index.js', async (importOriginal) => {
  const { getTableName } = await import('drizzle-orm');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  /**
   * Identify a table by its physical name rather than by module identity: a
   * dynamically imported module is a separate module instance under vitest, so
   * `===` against a schema export silently sends reads down the wrong branch.
   */
  const tableName = (table: unknown): string | null => {
    try {
      return getTableName(table as never);
    } catch {
      return null;
    }
  };

  // Allocate per-query table tracking so concurrent Promise.all `db.select()`
  // calls cannot clobber each other's source table.
  function makeSelectBuilder() {
    let source: unknown = null;
    let whereExpr: unknown = undefined;
    const rows = (): unknown[] => {
      const name = tableName(source);
      const params = whereExpr ? dialect.sqlToQuery(whereExpr as never).params : [];
      switch (name) {
        case 'pupils':
          return classState.pupils;
        case 'observation_rounds':
          return classState.round ? [classState.round] : [];
        case 'evaluations':
          return classState.evaluations;
        case 'evaluation_items':
          return classState.evaluationItems;
        case 'behavior_cards':
          return classState.behaviorCards;
        case 'final_ranks':
          return classState.finalRanks;
        case 'class_round_locks':
          return [classState.classLockRow];
        case 'pupil_subject_teachers':
          return classState.pupilSubjectTeachers;
        case 'teachers':
          return params.length > 0
            ? classState.teachers.filter((t) => t.id === params[0])
            : classState.teachers;
        case 'teaching_assignments':
          if (params.length === 0) return classState.teachingAssignments;
          if (params.length === 1) {
            return classState.teachingAssignments.filter((a) => a.teacherId === params[0]);
          }
          return classState.teachingAssignments.filter(
            (a) => a.teacherId === params[0] && params.slice(1).includes(a.classId),
          );
        case 'school_classes': {
          if (classState.schoolClasses.length > 0) {
            if (whereExpr) {
              classState.schoolClassWhereParams.push(params);
            }
            // Real-classes filter (`name <> 'LW' AND grade > 0`) vs ID lookup (`id IN (...)` / `id = $1`)
            if (params.length > 0 && params.every((p) => typeof p === 'number')) {
              return classState.schoolClasses.filter((c) => params.includes(c.id));
            }
            return classState.schoolClasses
              .filter((c) => c.name !== 'LW' && c.grade > 0)
              .sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name) || a.id - b.id);
          }
          return classState.schoolClassName ? [{ name: classState.schoolClassName }] : [];
        }
        default:
          return [];
      }
    };

    const query = {
      from: (table: unknown) => {
        source = table;
        classState.selectTables.push(tableName(table) ?? 'unknown');
        return query;
      },
      where: (expr?: unknown) => {
        whereExpr = expr;
        return query;
      },
      orderBy: () => query,
      then: <T>(onFulfilled: (value: unknown[]) => T) => Promise.resolve(rows()).then(onFulfilled),
      limit: async () => rows(),
    };
    return query;
  }

  const poolMock = {
    query: async () => {
      classState.poolQueryCount += 1;
      if (classState.hoursError) throw classState.hoursError;
      return { rows: classState.hoursRows };
    },
  };

  return {
    ...(await importOriginal<typeof import('../db/index.js')>()),
    getPool: () => poolMock,
    db: {
      select: () => makeSelectBuilder(),
      // Timetable hours are advisory: the route tolerates the lookup failing,
      // and the mock must too, or a shape mismatch would silently mask a real
      // break in the fields this test is about.
      getPool: () => poolMock,
    },
  };
});

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  SUBMISSION_DEADLINE: '2099-01-01T00:00:00.000Z',
};

let app: FastifyInstance | null = null;

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { buildServer } = await import('../index.js');
  try {
    app = await buildServer(async () => ({ sessionVersion: 0, mustChangePassword: false, teacherActive: true }));
    await app.ready();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in TEST_ENV)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
});

function sessionCookie(): string {
  return app!.jwt.sign(
    {
      id: 'teacher-1',
      username: 'kv',
      role: 'head_teacher',
      teacherId: 1,
      mustChangePassword: false,
      sessionVersion: 0,
    },
    { expiresIn: '1h' },
  );
}

function resetState(): void {
  classState.round = null;
  classState.classLockRow = { isLocked: false };
  classState.finalRanks = [];
  classState.pupils = [];
  classState.evaluations = [];
  classState.evaluationItems = [];
  classState.behaviorCards = [];
  classState.pupilSubjectTeachers = [];
  classState.schoolClassName = null;
  classState.schoolClasses = [];
  classState.teachers = [];
  classState.teachingAssignments = [];
  classState.hoursRows = [];
  classState.hoursError = null;
  classState.selectTables = [];
  classState.schoolClassWhereParams = [];
  classState.poolQueryCount = 0;
  classState.useRealGuards = false;
  classState.access = {
    classId: 1,
    exists: true,
    isAdmin: false,
    isHeadmaster: true,
    isKv: false,
    teaches: true,
    isCoreTeacher: true,
    subjects: [],
    canRead: true,
    canRecord: true,
    canRate: true,
    canManagePupils: true,
    canRunConference: false,
  };
}

describe('GET /api/classes/:classId/pupils rubric configuration', () => {
  beforeAll(() => {
    resetState();
  });

  it('delivers the configured rubric thresholds to the client', async () => {
    // The client's raster maths must agree with the server's, or a pupil can
    // read Meister on screen while the server stores Lehrling. The only way to
    // keep them agreeing is to send the numbers with the payload.
    resetState();

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes/1/pupils',
      headers: { cookie: 'smile_session=' + sessionCookie() },
    });

    expect(res.statusCode).toBe(200);
    const { config } = await import('../config.js');
    expect(res.json().rubricConfig).toEqual({
      meister: config.rankThresholds.meister,
      geselle: config.rankThresholds.geselle,
      itemCount: config.rubricItemCount,
      aggregation: config.rankAggregation,
    });
  });

  it('delivers them on the empty-class shortcut too', async () => {
    // The shortcut for class 999 skips the roster query entirely. A client that
    // reads `rubricConfig` unconditionally would see `undefined` there and fall
    // back to its own literals, which is exactly the drift this task removes.
    resetState();

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes/999/pupils',
      headers: { cookie: 'smile_session=' + sessionCookie() },
    });

    expect(res.statusCode).toBe(200);
    const { config } = await import('../config.js');
    expect(res.json().rubricConfig).toEqual({
      meister: config.rankThresholds.meister,
      geselle: config.rankThresholds.geselle,
      itemCount: config.rubricItemCount,
      aggregation: config.rankAggregation,
    });
  });

  it('refuses the Lernwerkstatt room shell to a caller without read access to room 999', async () => {
    // The 999 shortcut used to answer any authenticated caller before any access
    // check. Now the same rule as the WebSocket room applies: duty teacher or
    // school leadership only.
    resetState();
    classState.access = { ...classState.access!, classId: 999, canRead: false };

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes/999/pupils',
      headers: { cookie: 'smile_session=' + sessionCookie() },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().pupils).toBeUndefined();
    resetState();
  });

  it('attaches assignedTeachers and assignedGroups to each pupil in the roster', async () => {
    resetState();
    classState.pupils = [
      { id: 4632, classId: 1, fullName: 'Burak Bayraktar', isArchived: false },
      { id: 4633, classId: 1, fullName: 'Gülderen Tanriseven', isArchived: false },
    ];
    classState.pupilSubjectTeachers = [
      { id: 1, pupilId: 4632, classId: 1, subjectCode: 'TUD', teacherId: 314, groupName: 'TUD_4B_TAS' },
      { id: 2, pupilId: 4633, classId: 1, subjectCode: 'TUD', teacherId: 247, groupName: 'TUD_4B_AKU' },
    ];

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes/1/pupils',
      headers: { cookie: 'smile_session=' + sessionCookie() },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.pupils).toHaveLength(2);

    const burak = body.pupils.find((p: any) => p.id === 4632);
    expect(burak.assignedTeachers).toEqual({ TUD: [314] });
    expect(burak.assignedGroups).toEqual({ TUD: 'TUD_4B_TAS' });

    const gulderen = body.pupils.find((p: any) => p.id === 4633);
    expect(gulderen.assignedTeachers).toEqual({ TUD: [247] });
    expect(gulderen.assignedGroups).toEqual({ TUD: 'TUD_4B_AKU' });
  });

  it('computes post-confirmation demotion steps without double-demoting pre-conference cards', async () => {
    resetState();
    classState.round = {
      id: 'round-1',
      isLocked: false,
      startsOn: new Date('2026-09-14T00:00:00Z'),
      endsOn: new Date('2027-02-15T00:00:00Z'),
    } as any;
    const confirmedAt = new Date('2026-11-03T13:25:35Z');
    classState.pupils = [
      { id: 5572, classId: 1, fullName: 'Gapp Emil', isArchived: false },
      { id: 5573, classId: 1, fullName: 'Pre Red Pupil', isArchived: false },
    ];
    classState.finalRanks = [
      { pupilId: 5572, rank: 'Meister', confirmedAt },
      { pupilId: 5573, rank: 'Geselle', confirmedAt },
    ];
    classState.behaviorCards = [
      // Emil: 3 active yellow cards after conference confirmation -> 1 demotion step.
      { id: 'y1', pupilId: 5572, cardType: 'yellow', createdAt: new Date('2026-11-04T07:55:10Z'), revokedAt: null },
      { id: 'y2', pupilId: 5572, cardType: 'yellow', createdAt: new Date('2026-11-06T09:41:27Z'), revokedAt: null },
      { id: 'y3', pupilId: 5572, cardType: 'yellow', createdAt: new Date('2026-11-17T06:51:59Z'), revokedAt: null },
      // Pre Red Pupil: red card issued before confirmation -> already factored in -> 0 steps.
      { id: 'r1', pupilId: 5573, cardType: 'red', createdAt: new Date('2026-10-20T09:00:00Z'), revokedAt: null },
    ];

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes/1/pupils',
      headers: { cookie: 'smile_session=' + sessionCookie() },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    const emil = body.pupils.find((p: any) => p.id === 5572);
    expect(emil.finalRank).toBe('Meister');
    expect(emil.rankDemotionSteps).toBe(1);
    expect(emil.finalRankConfirmedAt).toBe(confirmedAt.toISOString());

    const preRed = body.pupils.find((p: any) => p.id === 5573);
    expect(preRed.finalRank).toBe('Geselle');
    expect(preRed.rankDemotionSteps).toBe(0);
    expect(typeof body.officialConferenceDate).toBe('string');
    expect(Number.isFinite(new Date(body.officialConferenceDate).getTime())).toBe(true);
  });
});

describe('GET /api/classes batched access and pagination', () => {
  function teacherSessionCookie(teacherId: number): string {
    return app!.jwt.sign(
      {
        id: `teacher-${teacherId}`,
        username: `teacher-${teacherId}`,
        role: 'teacher',
        teacherId,
        mustChangePassword: false,
        sessionVersion: 0,
      },
      { expiresIn: '1h' },
    );
  }

  it('executes a constant number of database queries for N=10 and N=20 visible classes', async () => {
    const { getTeacher, invalidateTeacherCache, getClassAccess } = await import('../lib/guards.js');
    const teacherId = 42;

    const counts: Record<number, { selects: number; poolQueries: number; total: number }> = {};

    for (const n of [10, 20]) {
      resetState();
      classState.useRealGuards = true;
      invalidateTeacherCache();
      vi.mocked(getClassAccess).mockClear();

      classState.teachers = [
        { id: teacherId, shortName: 'TST', fullName: 'Test Teacher', active: true },
      ];
      classState.schoolClasses = Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        name: `${Math.floor(i / 5) + 1}${String.fromCharCode(65 + (i % 5))}`,
        grade: Math.floor(i / 5) + 1,
        headTeacher1: i === 0 ? 'Test Teacher (TST)' : null,
        headTeacher2: null,
      }));
      classState.teachingAssignments = Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        teacherId,
        classId: i + 1,
        subjectCode: i % 2 === 0 ? 'D' : 'MUS',
        subjectName: i % 2 === 0 ? 'Deutsch' : 'Musik',
      }));

      // Warm the teacher cache before measuring the request
      await getTeacher(teacherId);
      classState.selectTables = [];
      classState.poolQueryCount = 0;

      const res = await app!.inject({
        method: 'GET',
        url: '/api/classes',
        headers: { cookie: 'smile_session=' + teacherSessionCookie(teacherId) },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toHaveLength(n);
      expect(body[0]).toMatchObject({
        id: 1,
        isKv: true,
        isCoreTeacher: true,
        canAccessRaster: true,
        canRate: true,
      });
      expect(body[1]).toMatchObject({
        id: 2,
        isKv: false,
        isCoreTeacher: false,
        canAccessRaster: false,
        canRate: true,
      });
      // Must NOT fall back to per-class getClassAccess loops
      expect(getClassAccess).not.toHaveBeenCalled();

      // Regression guard: each table is queried at most once per request
      expect(classState.selectTables.filter((t) => t === 'school_classes')).toHaveLength(1);
      expect(classState.selectTables.filter((t) => t === 'teaching_assignments')).toHaveLength(1);
      expect(classState.selectTables.length).toBeLessThanOrEqual(2);
      expect(classState.poolQueryCount).toBeLessThanOrEqual(1);

      counts[n] = {
        selects: classState.selectTables.length,
        poolQueries: classState.poolQueryCount,
        total: classState.selectTables.length + classState.poolQueryCount,
      };
    }

    // Constant O(1) query count across N=10 and N=20 in a single concurrent wave:
    // 1 (realClasses) + 1 (teachingAssignments) + 1 (timetable hours) = 3
    expect(counts[10]).toEqual({ selects: 2, poolQueries: 1, total: 3 });
    expect(counts[20]).toEqual({ selects: 2, poolQueries: 1, total: 3 });
  });

  it('filters visible classes before paginating and preserves grade, name, id order without redundant school_classes lookups', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    const teacherId = 77;
    resetState();
    invalidateTeacherCache();

    classState.teachers = [
      { id: teacherId, shortName: 'PAG', fullName: 'Page Teacher', active: true },
    ];
    // Unordered input to confirm grade, name, id ordering is preserved
    classState.schoolClasses = [
      { id: 10, name: '1A', grade: 1, headTeacher1: null, headTeacher2: null },
      { id: 11, name: '1B', grade: 1, headTeacher1: null, headTeacher2: null },
      { id: 20, name: '2A', grade: 2, headTeacher1: null, headTeacher2: null },
      { id: 21, name: '2B', grade: 2, headTeacher1: null, headTeacher2: null },
      { id: 30, name: '3A', grade: 3, headTeacher1: null, headTeacher2: null },
      { id: 31, name: '3B', grade: 3, headTeacher1: null, headTeacher2: null },
      { id: 40, name: '4A', grade: 4, headTeacher1: null, headTeacher2: null },
      { id: 41, name: '4B', grade: 4, headTeacher1: null, headTeacher2: null },
    ];
    // Teacher only sees 5 of the 8 classes: 1B (11), 2B (21), 3A (30), 3B (31), 4B (41)
    classState.teachingAssignments = [11, 21, 30, 31, 41].map((classId, idx) => ({
      id: idx + 1,
      teacherId,
      classId,
      subjectCode: 'M',
      subjectName: 'Mathematik',
    }));

    await getTeacher(teacherId);
    classState.selectTables = [];
    classState.schoolClassWhereParams = [];
    classState.poolQueryCount = 0;

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes?limit=2&offset=2',
      headers: { cookie: 'smile_session=' + teacherSessionCookie(teacherId) },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    // Filtered visible list is [11 (1B), 21 (2B), 30 (3A), 31 (3B), 41 (4B)].
    // Offset 2, limit 2 must return [30 (3A), 31 (3B)] in grade, name, id order.
    expect(body.map((c: { id: number; name: string }) => ({ id: c.id, name: c.name }))).toEqual([
      { id: 30, name: '3A' },
      { id: 31, name: '3B' },
    ]);
    expect(body[0]).toMatchObject({
      id: 30,
      isCoreTeacher: true,
      canAccessRaster: true,
      canRate: true,
      isKv: false,
    });

    // Zero redundant `school_classes` ID lookups — preloaded rows are reused in getClassAccessMap
    const idLookupParams = classState.schoolClassWhereParams.filter(
      (params) => params.length > 0 && params.every((p) => typeof p === 'number'),
    );
    expect(idLookupParams).toEqual([]);
    expect(classState.selectTables.filter((t) => t === 'school_classes')).toHaveLength(1);
    expect(classState.selectTables.filter((t) => t === 'teaching_assignments')).toHaveLength(1);
  });

  it('rejects unauthorized all=true callers with 403 before running class-list queries', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    const teacherId = 88;
    resetState();
    invalidateTeacherCache();

    classState.teachers = [
      { id: teacherId, shortName: 'REG', fullName: 'Regular Teacher', active: true },
    ];
    await getTeacher(teacherId);
    classState.selectTables = [];
    classState.poolQueryCount = 0;

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes?all=true',
      headers: { cookie: 'smile_session=' + teacherSessionCookie(teacherId) },
    });

    expect(res.statusCode).toBe(403);
    expect(classState.selectTables).toEqual([]);
    expect(classState.poolQueryCount).toBe(0);
  });

  it('serves leaders with mySubjects and hours in one wave without duplicate queries', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    const leaderId = 10;
    resetState();
    invalidateTeacherCache();

    classState.teachers = [
      { id: leaderId, shortName: 'SLC', fullName: 'Schulleitung Chef', active: true },
    ];
    classState.schoolClasses = [
      { id: 1, name: '1A', grade: 1, headTeacher1: null, headTeacher2: null },
      { id: 2, name: '2A', grade: 2, headTeacher1: null, headTeacher2: null },
    ];
    classState.teachingAssignments = [
      { id: 1, teacherId: leaderId, classId: 1, subjectCode: 'M', subjectName: 'Mathematik' },
    ];
    classState.hoursRows = [{ class_id: 1, subject_code: 'M', hours: 4 }];

    await getTeacher(leaderId);
    classState.selectTables = [];
    classState.poolQueryCount = 0;

    const leaderCookie = app!.jwt.sign(
      {
        id: 'leader-10',
        username: 'slc',
        role: 'head_teacher',
        teacherId: leaderId,
        mustChangePassword: false,
        sessionVersion: 0,
      },
      { expiresIn: '1h' },
    );

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes',
      headers: { cookie: 'smile_session=' + leaderCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({
      id: 1,
      canAccessRaster: true,
      isCoreTeacher: true,
      canRate: true,
      isKv: false,
      mySubjects: [{ code: 'M', name: 'Mathematik', isCoreSmile: true, hours: 4 }],
    });
    expect(body[1]).toMatchObject({
      id: 2,
      mySubjects: [],
    });
    expect(classState.selectTables.filter((t) => t === 'school_classes')).toHaveLength(1);
    expect(classState.selectTables.filter((t) => t === 'teaching_assignments')).toHaveLength(1);
    expect(classState.poolQueryCount).toBe(1);
  });

  it('falls back to hours: 0 when timetable_lessons query fails without failing the request', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    const teacherId = 99;
    resetState();
    invalidateTeacherCache();

    classState.teachers = [
      { id: teacherId, shortName: 'ERR', fullName: 'Error Fallback Teacher', active: true },
    ];
    classState.schoolClasses = [
      { id: 1, name: '1A', grade: 1, headTeacher1: null, headTeacher2: null },
    ];
    classState.teachingAssignments = [
      { id: 1, teacherId, classId: 1, subjectCode: 'D', subjectName: 'Deutsch' },
    ];
    classState.hoursError = new Error('simulated timetable failure');

    await getTeacher(teacherId);
    classState.selectTables = [];
    classState.poolQueryCount = 0;

    const res = await app!.inject({
      method: 'GET',
      url: '/api/classes',
      headers: { cookie: 'smile_session=' + teacherSessionCookie(teacherId) },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveLength(1);
    expect(body[0].mySubjects).toEqual([
      { code: 'D', name: 'Deutsch', isCoreSmile: true, hours: 0 },
    ]);
  });
});

