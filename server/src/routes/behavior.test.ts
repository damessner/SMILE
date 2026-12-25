import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Rows the mocked database returns for the behaviour overview. Each table is routed
 * by physical name, because the route imports tables from the schema module and a
 * dynamic import can hand the test a different module instance.
 */
const state = vi.hoisted(() => ({
  classes: [] as Array<Record<string, unknown>>,
  pupils: [] as Array<Record<string, unknown>>,
  cards: [] as Array<Record<string, unknown>>,
  incidents: [] as Array<Record<string, unknown>>,
  ranks: [] as Array<Record<string, unknown>>,
  teachers: [] as Array<{ id: number; shortName: string; fullName: string; active: boolean }>,
  teachingAssignments: [] as Array<{
    id: number;
    teacherId: number;
    classId: number;
    subjectCode: string;
    subjectName: string;
  }>,
  globalAccess: {
    isAdmin: false,
    isHeadmaster: false,
    teacherId: 101,
    classIds: [1] as number[] | null,
  },
  classAccess: {} as Record<number, Record<string, unknown>>,
  useRealGuards: false,
  selectTables: [] as string[],
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const tableName = (table: unknown): string | null => {
    try {
      return getTableName(table as never);
    } catch {
      return null;
    }
  };

  function makeSelectBuilder() {
    let source: unknown = null;
    let whereExpr: unknown = undefined;
    const rows = (): unknown[] => {
      const name = tableName(source);
      const params = whereExpr ? dialect.sqlToQuery(whereExpr as never).params : [];
      switch (name) {
        case 'school_classes':
          if (
            state.useRealGuards &&
            params.length > 0 &&
            params.every((p) => typeof p === 'number')
          ) {
            return state.classes.filter((c) => params.includes(c.id as number));
          }
          return state.classes;
        case 'pupils':
          return state.pupils;
        case 'behavior_cards':
          return state.cards;
        case 'timeout_incidents':
          return state.incidents;
        case 'final_ranks':
          return state.ranks;
        case 'teachers':
          return params.length > 0
            ? state.teachers.filter((t) => t.id === params[0])
            : state.teachers;
        case 'teaching_assignments':
          if (params.length === 0) return state.teachingAssignments;
          if (params.length === 1) {
            return state.teachingAssignments.filter((a) => a.teacherId === params[0]);
          }
          return state.teachingAssignments.filter(
            (a) => a.teacherId === params[0] && params.slice(1).includes(a.classId),
          );
        default:
          return [];
      }
    };
    const query = {
      from: (table: unknown) => {
        source = table;
        state.selectTables.push(tableName(table) ?? 'unknown');
        return query;
      },
      innerJoin: () => query,
      where: (expr?: unknown) => {
        whereExpr = expr;
        return query;
      },
      orderBy: () => query,
      // biome-ignore lint/suspicious/noThenProperty: Drizzle query builder mock implements a thenable so callers can await it directly.
      then: <T>(resolve: (value: unknown[]) => T) => Promise.resolve(rows()).then(resolve),
      limit: async () => rows(),
    };
    return query;
  }

  return { ...actual, db: { select: () => makeSelectBuilder() } };
});

vi.mock('../lib/rounds.js', () => ({
  getLatestRound: vi.fn(async () => ({ id: 'round-1', isLocked: false })),
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getGlobalAccess: vi.fn(async (user) =>
      state.useRealGuards ? actual.getGlobalAccess(user) : state.globalAccess,
    ),
    getClassAccess: vi.fn(async (user, classId: number) =>
      state.useRealGuards
        ? actual.getClassAccess(user, classId)
        : {
            exists: true,
            classId,
            canRecord: false,
            canRead: true,
            ...(state.classAccess[classId] ?? {}),
          },
    ),
    getClassAccessMap: vi.fn(async (user, classIds: readonly number[]) => {
      if (state.useRealGuards) {
        return actual.getClassAccessMap(user, classIds);
      }
      const map = new Map<number, unknown>();
      for (const classId of new Set(classIds)) {
        map.set(classId, {
          exists: true,
          classId,
          canRecord: false,
          canRead: true,
          ...(state.classAccess[classId] ?? {}),
        });
      }
      return map as never;
    }),
  };
});

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-behavior-tests',
  CORS_ALLOWED_ORIGINS: '',
  BEHAVIOUR_SCHOOL_WIDE: 'true',
};

let app: FastifyInstance;
let savedEnvironment: NodeJS.ProcessEnv;
let configModule: typeof import('../config.js');

function token(role: 'teacher' | 'admin' = 'teacher') {
  return app.jwt.sign({
    id: 'behaviour-teacher',
    username: 'teacher',
    role,
    teacherId: role === 'teacher' ? 101 : undefined,
    mustChangePassword: false,
    sessionVersion: 0,
  });
}

async function fetchOverview(role: 'teacher' | 'admin' = 'teacher') {
  return app.inject({
    method: 'GET',
    url: '/api/behavior/overview',
    headers: { cookie: `smile_session=${token(role)}` },
  });
}

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  configModule = await import('../config.js');
  const { buildServer } = await import('../index.js');
  app = await buildServer(async (userId) => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
    ...(userId === 'leader-1' ? { role: 'teacher' as const, teacherShortName: 'SLC' } : {}),
  }));
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app?.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnvironment)) delete process.env[key];
  }
  Object.assign(process.env, savedEnvironment);
});

afterEach(() => {
  (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = true;
  state.classes = [
    { id: 1, name: '1a', grade: 1 },
    { id: 2, name: '2b', grade: 2 },
  ];
  state.pupils = [
    { id: 11, fullName: 'Anna Muster', classId: 1, className: '1a', grade: 1 },
    { id: 22, fullName: 'Bert Beispiel', classId: 2, className: '2b', grade: 2 },
  ];
  state.cards = [
    { pupilId: 11, cardType: 'green' },
    { pupilId: 22, cardType: 'yellow' },
    { pupilId: 22, cardType: 'yellow' },
  ];
  state.incidents = [
    // `expiresAt` is explicit and in the future: an `active` row with no expiry is only
    // "current" for the rest of its own day (lib/timeout-activity.ts), so a fixed past
    // `sentAt` would model a stale incident rather than a pupil who is in the room now.
    {
      id: 't-active',
      pupilId: 11,
      kind: 'timeout',
      status: 'active',
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      taskAssignment: 'Arbeitsblatt',
    },
    {
      id: 't-done',
      pupilId: 11,
      kind: 'timeout',
      status: 'resolved',
      sentAt: new Date('2026-11-10T08:00:00Z'),
      taskAssignment: 'Arbeitsblatt',
    },
    {
      id: 'c-done',
      pupilId: 22,
      kind: 'cooldown',
      status: 'resolved',
      sentAt: new Date('2026-11-11T08:00:00Z'),
      taskAssignment: 'Pause',
    },
  ];
  state.ranks = [{ pupilId: 11, rank: 'Meister' }];
  state.globalAccess = { isAdmin: false, isHeadmaster: false, teacherId: 101, classIds: [1] };
  state.classAccess = { 1: { canRecord: true } };
  state.teachers = [];
  state.teachingAssignments = [];
  state.useRealGuards = false;
  state.selectTables = [];
});

describe('GET /api/behavior/overview', () => {
  it('refuses pupil logins', async () => {
    const pupilToken = app.jwt.sign({
      id: 'behaviour-pupil',
      username: 'pupil',
      role: 'pupil',
      mustChangePassword: false,
      sessionVersion: 0,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/behavior/overview',
      headers: { cookie: `smile_session=${pupilToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('returns every class and pupil with behaviour status while the policy is on', async () => {
    const res = await fetchOverview();
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.schoolWide).toBe(true);
    expect(body.classes).toHaveLength(2);
    expect(body.pupils).toHaveLength(2);

    const anna = body.pupils.find((p: { id: number }) => p.id === 11);
    expect(anna).toMatchObject({
      fullName: 'Anna Muster',
      className: '1a',
      rank: 'Meister',
      counts: { green: 1, yellow: 0, red: 0, timeout: 2, cooldown: 0 },
      canRecord: true,
    });
    expect(anna.activeIncident).toMatchObject({ id: 't-active', kind: 'timeout' });
    expect(anna.stage.level).toBeLessThanOrEqual(0);

    const bert = body.pupils.find((p: { id: number }) => p.id === 22);
    expect(bert.counts).toMatchObject({ yellow: 2, cooldown: 1 });
    expect(bert.rank).toBeNull();
  });

  it('does not double-count Cool-Downs and ignores expired active incidents', async () => {
    const past = new Date(Date.now() - 60 * 60 * 1000);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    state.cards = [
      { pupilId: 11, cardType: 'cooldown' },
      { pupilId: 22, cardType: 'cooldown' },
    ];
    state.incidents = [
      {
        id: 'cd-11',
        pupilId: 11,
        kind: 'cooldown',
        status: 'active',
        sentAt: new Date('2026-11-12T08:00:00Z'),
        expiresAt: future,
        taskAssignment: 'Pause',
      },
      {
        id: 't-expired',
        pupilId: 22,
        kind: 'timeout',
        status: 'active',
        sentAt: new Date('2026-11-12T07:00:00Z'),
        expiresAt: past,
        taskAssignment: 'Abgelaufen',
      },
      {
        id: 'cd-22',
        pupilId: 22,
        kind: 'cooldown',
        status: 'resolved',
        sentAt: new Date('2026-11-11T07:00:00Z'),
        expiresAt: past,
        taskAssignment: 'Pause',
      },
    ];

    const res = await fetchOverview();
    expect(res.statusCode).toBe(200);
    const body = res.json();

    const anna = body.pupils.find((p: { id: number }) => p.id === 11);
    expect(anna.counts.cooldown).toBe(1);
    expect(anna.activeIncident).toMatchObject({ id: 'cd-11', kind: 'cooldown' });

    const bert = body.pupils.find((p: { id: number }) => p.id === 22);
    expect(bert.counts.cooldown).toBe(1);
    expect(bert.activeIncident).toBeNull();
  });

  it('scopes the list to the caller when the policy is off', async () => {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    // The real query filters `pupils.class_id = ANY(...)`; the mock returns whole
    // tables, so this row set represents what PostgreSQL would hand the route.
    state.pupils = state.pupils.filter((p) => p.classId === 1);

    const res = await fetchOverview();
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.schoolWide).toBe(false);
    expect(body.classes.map((cls: { id: number }) => cls.id)).toEqual([1]);
    expect(body.pupils.map((p: { id: number }) => p.id)).toEqual([11]);
    // The per-class gate decides here; class 1 grants canRecord.
    expect(body.pupils[0].canRecord).toBe(true);
  });

  /**
   * A Time-Out recorded after the last bell has no `expires_at` ("manual release"). The
   * overview read that as "still active" with no age check, so the pupil was shown as
   * sitting in the Lernwerkstatt on every following day until somebody released them.
   */
  it('does not report a Time-Out recorded on an earlier day as currently active', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    state.incidents = [
      {
        id: 't-stale',
        pupilId: 11,
        kind: 'timeout',
        status: 'active',
        sentAt: yesterday,
        expiresAt: null,
        taskAssignment: 'Gestern',
      },
    ];

    const res = await fetchOverview();
    expect(res.statusCode).toBe(200);
    const body = res.json();

    const anna = body.pupils.find((p: { id: number }) => p.id === 11);
    // Still counted as a Time-Out in the tally - only the "currently in the room" flag clears.
    expect(anna.counts.timeout).toBe(1);
    expect(anna.activeIncident).toBeNull();
  });

  it('keeps a Time-Out without an expiry that was recorded today', async () => {
    state.incidents = [
      {
        id: 't-today',
        pupilId: 11,
        kind: 'timeout',
        status: 'active',
        sentAt: new Date(),
        expiresAt: null,
        taskAssignment: 'Heute',
      },
    ];

    const res = await fetchOverview();
    const anna = res.json().pupils.find((p: { id: number }) => p.id === 11);
    expect(anna.activeIncident).toMatchObject({ id: 't-today' });
  });

  it('honours a leadership scope in restricted mode', async () => {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.globalAccess = {
      isAdmin: true,
      isHeadmaster: true,
      teacherId: undefined as never,
      classIds: null,
    };

    const res = await fetchOverview('admin');
    expect(res.statusCode).toBe(200);
    expect(res.json().classes).toHaveLength(2);
  });

  it('demotes a confirmed rank after 3 post-confirmation yellow cards without double-demoting pre-conference cards', async () => {
    const confirmedAt = new Date('2026-11-03T13:25:35Z');
    state.ranks = [
      { pupilId: 11, rank: 'Meister', confirmedAt },
      { pupilId: 22, rank: 'Geselle', confirmedAt },
    ];
    state.cards = [
      // Pupil 11: 3 yellow cards issued after conference confirmation -> Geselle.
      { pupilId: 11, cardType: 'yellow', createdAt: new Date('2026-11-04T07:55:00Z') },
      { pupilId: 11, cardType: 'yellow', createdAt: new Date('2026-11-06T09:41:00Z') },
      { pupilId: 11, cardType: 'yellow', createdAt: new Date('2026-11-17T06:51:00Z') },
      // Pupil 22: 1 red card issued before confirmation -> already reflected in Geselle.
      { pupilId: 22, cardType: 'red', createdAt: new Date('2026-10-20T09:00:00Z') },
    ];

    const res = await fetchOverview();
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.pupils.find((p: { id: number }) => p.id === 11)?.rank).toBe('Geselle');
    expect(body.pupils.find((p: { id: number }) => p.id === 22)?.rank).toBe('Geselle');
  });

  it('executes constant O(1) access queries for N=10 and N=20 visible classes when behaviourSchoolWide is false', async () => {
    const { getTeacher, invalidateTeacherCache, getClassAccess } = await import('../lib/guards.js');
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.useRealGuards = true;

    const accessCounts: Record<number, number> = {};
    const totalSelectCounts: Record<number, number> = {};

    for (const n of [10, 20]) {
      invalidateTeacherCache();
      vi.mocked(getClassAccess).mockClear();

      state.teachers = [{ id: 101, shortName: 'BEH', fullName: 'Behavior Teacher', active: true }];
      state.classes = Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        name: `${Math.floor(i / 5) + 1}${String.fromCharCode(65 + (i % 5))}`,
        grade: Math.floor(i / 5) + 1,
        headTeacher1: null,
        headTeacher2: null,
      }));
      state.teachingAssignments = Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        teacherId: 101,
        classId: i + 1,
        subjectCode: 'D',
        subjectName: 'Deutsch',
      }));
      state.pupils = Array.from({ length: n }, (_, i) => ({
        id: 1000 + i,
        fullName: `Pupil ${i + 1}`,
        classId: i + 1,
        className: `${Math.floor(i / 5) + 1}${String.fromCharCode(65 + (i % 5))}`,
        grade: Math.floor(i / 5) + 1,
      }));
      state.cards = [];
      state.incidents = [];
      state.ranks = [];

      // Warm the teacher cache before measuring
      await getTeacher(101);
      state.selectTables = [];

      const res = await fetchOverview('teacher');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.classes).toHaveLength(n);
      expect(body.pupils).toHaveLength(n);
      expect(body.pupils.every((p: { canRecord: boolean }) => p.canRecord === true)).toBe(true);
      expect(getClassAccess).not.toHaveBeenCalled();

      // Index 0 is the route's initial `allClasses` query on `school_classes`;
      // access queries are the remaining selects on `teachers`, `school_classes`,
      // `teaching_assignments`, and `timetable_lessons`.
      const accessTables = state.selectTables
        .slice(1)
        .filter(
          (t) =>
            t === 'teachers' ||
            t === 'school_classes' ||
            t === 'teaching_assignments' ||
            t === 'timetable_lessons',
        );
      accessCounts[n] = accessTables.length;
      totalSelectCounts[n] = state.selectTables.length;
    }

    // Constant 4 access queries: 2 (getGlobalAccess) + 2 (getClassAccessMap)
    expect(accessCounts[10]).toBe(4);
    expect(accessCounts[20]).toBe(4);
    expect(totalSelectCounts[10]).toBe(totalSelectCounts[20]);
  });

  it('respects read-only viewAs sessions when resolving batched canRecord in restricted mode', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.useRealGuards = true;
    invalidateTeacherCache();

    state.teachers = [{ id: 101, shortName: 'BEH', fullName: 'Behavior Teacher', active: true }];
    state.classes = [{ id: 1, name: '1a', grade: 1, headTeacher1: null, headTeacher2: null }];
    state.teachingAssignments = [
      { id: 1, teacherId: 101, classId: 1, subjectCode: 'D', subjectName: 'Deutsch' },
    ];
    state.pupils = [{ id: 11, fullName: 'Anna Muster', classId: 1, className: '1a', grade: 1 }];
    state.cards = [];
    state.incidents = [];
    state.ranks = [];
    await getTeacher(101);

    const viewAsToken = app.jwt.sign({
      id: 'behaviour-teacher',
      username: 'teacher',
      role: 'teacher',
      teacherId: 101,
      mustChangePassword: false,
      sessionVersion: 0,
      viewAs: true,
      act: 'leader-1',
      actUsername: 'slc',
      actSessionVersion: 0,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/behavior/overview',
      headers: { cookie: `smile_session=${viewAsToken}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.pupils).toHaveLength(1);
    expect(body.pupils[0].canRecord).toBe(false);
  });
});
