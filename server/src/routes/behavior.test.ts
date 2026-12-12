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
  round: { id: 'round-1', isLocked: false, startsOn: null, endsOn: null } as {
    id: string;
    isLocked: boolean;
    startsOn?: Date | null;
    endsOn?: Date | null;
  } | null,
  teachers: [] as Array<{ id: number; shortName: string; fullName: string; active: boolean }>,
  teachingAssignments: [] as Array<{
    id: number;
    teacherId: number;
    classId: number;
    subjectCode: string;
    subjectName: string;
  }>,
  globalAccess: { isAdmin: false, isHeadmaster: false, teacherId: 101, classIds: [1] as number[] | null },
  classAccess: {} as Record<number, Record<string, unknown>>,
  useRealGuards: false,
  selectTables: [] as string[],
  onQuery: null as null | ((table: string, method: 'select' | 'selectDistinctOn') => Promise<void> | void),
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const { isCardInRound } = await import('../lib/rank-demotion.js');
  const { isCurrentTimeOut } = await import('../lib/timeout-activity.js');
  const dialect = new PgDialect();
  const tableName = (table: unknown): string | null => {
    try {
      return getTableName(table as never);
    } catch {
      return null;
    }
  };

  function makeSelectBuilder(method: 'select' | 'selectDistinctOn') {
    let source: unknown = null;
    let whereExpr: unknown = undefined;
    let grouped = false;
    const rows = (): unknown[] => {
      const name = tableName(source);
      const params = whereExpr ? dialect.sqlToQuery(whereExpr as never).params : [];
      switch (name) {
        case 'school_classes':
          if (state.useRealGuards && params.length > 0 && params.every((p) => typeof p === 'number')) {
            return state.classes.filter((c) => params.includes(c.id as number));
          }
          return state.classes;
        case 'pupils':
          return state.pupils;
        case 'behavior_cards': {
          if (!grouped) return state.cards;
          const rankByPupil = new Map(
            state.ranks.map((r) => [r.pupilId as number, r.confirmedAt as Date | string | null | undefined]),
          );
          const agg = new Map<
            number,
            {
              pupilId: number;
              green: number;
              yellow: number;
              red: number;
              redAfterConfirm: number;
              yellowInRound: number;
              yellowInRoundAtConfirm: number;
            }
          >();
          for (const card of state.cards) {
            if (card.revokedAt != null) continue;
            const pupilId = card.pupilId as number;
            const entry = agg.get(pupilId) ?? {
              pupilId,
              green: 0,
              yellow: 0,
              red: 0,
              redAfterConfirm: 0,
              yellowInRound: 0,
              yellowInRoundAtConfirm: 0,
            };
            const cardType = card.cardType as string;
            const createdAt = card.createdAt as Date | string | null | undefined;
            const confirmedAt = rankByPupil.get(pupilId) ?? null;
            const confirmMs = confirmedAt != null ? new Date(confirmedAt).getTime() : null;
            const createdMs = createdAt != null ? new Date(createdAt).getTime() : null;
            if (cardType === 'green') entry.green += 1;
            else if (cardType === 'yellow') {
              entry.yellow += 1;
              if (isCardInRound(createdAt, state.round)) {
                entry.yellowInRound += 1;
                if (confirmMs !== null && createdMs !== null && createdMs <= confirmMs) {
                  entry.yellowInRoundAtConfirm += 1;
                }
              }
            } else if (cardType === 'red') {
              entry.red += 1;
              if (confirmMs !== null && createdMs !== null && createdMs > confirmMs) {
                entry.redAfterConfirm += 1;
              }
            }
            agg.set(pupilId, entry);
          }
          return Array.from(agg.values());
        }
        case 'timeout_incidents': {
          if (method === 'selectDistinctOn') {
            const now = new Date();
            const current = state.incidents
              .filter((inc) =>
                isCurrentTimeOut(
                  inc as { status: string; expiresAt: Date | string | null | undefined; sentAt: Date | string },
                  now,
                ),
              )
              .sort(
                (a, b) =>
                  new Date(b.sentAt as Date | string).getTime() -
                  new Date(a.sentAt as Date | string).getTime(),
              );
            const seen = new Set<number>();
            const picked: unknown[] = [];
            for (const inc of current) {
              const pid = inc.pupilId as number;
              if (seen.has(pid)) continue;
              seen.add(pid);
              picked.push(inc);
            }
            return picked;
          }
          if (!grouped) return state.incidents;
          const agg = new Map<number, { pupilId: number; timeout: number; cooldown: number }>();
          for (const inc of state.incidents) {
            const pupilId = inc.pupilId as number;
            const entry = agg.get(pupilId) ?? { pupilId, timeout: 0, cooldown: 0 };
            if (inc.kind === 'cooldown') entry.cooldown += 1;
            else if (inc.kind === 'timeout' || inc.kind == null) entry.timeout += 1;
            agg.set(pupilId, entry);
          }
          return Array.from(agg.values());
        }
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
    const execute = async (): Promise<unknown[]> => {
      const name = tableName(source) ?? 'unknown';
      if (state.onQuery) {
        await state.onQuery(name, method);
      }
      return rows();
    };
    const query = {
      from: (table: unknown) => {
        source = table;
        state.selectTables.push(tableName(table) ?? 'unknown');
        return query;
      },
      innerJoin: () => query,
      leftJoin: () => query,
      where: (expr?: unknown) => {
        whereExpr = expr;
        return query;
      },
      groupBy: () => {
        grouped = true;
        return query;
      },
      orderBy: () => query,
      then: <T>(resolve: (value: unknown[]) => T, reject?: (reason: unknown) => T) =>
        execute().then(resolve, reject),
      limit: async () => execute(),
    };
    return query;
  }

  return {
    ...actual,
    db: {
      select: () => makeSelectBuilder('select'),
      selectDistinctOn: () => makeSelectBuilder('selectDistinctOn'),
    },
  };
});

vi.mock('../lib/rounds.js', () => ({
  getLatestRound: vi.fn(async () => state.round),
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getGlobalAccess: vi.fn(async (user, options) =>
      state.useRealGuards ? actual.getGlobalAccess(user, options) : state.globalAccess,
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
    getClassAccessMap: vi.fn(async (user, classIds: readonly number[], options) => {
      if (state.useRealGuards) {
        return actual.getClassAccessMap(user, classIds, options);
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
    { id: 't-active', pupilId: 11, kind: 'timeout', status: 'active', sentAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000), taskAssignment: 'Arbeitsblatt' },
    { id: 't-done', pupilId: 11, kind: 'timeout', status: 'resolved', sentAt: new Date('2026-11-10T08:00:00Z'), taskAssignment: 'Arbeitsblatt' },
    { id: 'c-done', pupilId: 22, kind: 'cooldown', status: 'resolved', sentAt: new Date('2026-11-11T08:00:00Z'), taskAssignment: 'Pause' },
  ];
  state.ranks = [{ pupilId: 11, rank: 'Meister' }];
  state.round = { id: 'round-1', isLocked: false, startsOn: null, endsOn: null };
  state.globalAccess = { isAdmin: false, isHeadmaster: false, teacherId: 101, classIds: [1] };
  state.classAccess = { 1: { canRecord: true } };
  state.teachers = [];
  state.teachingAssignments = [];
  state.useRealGuards = false;
  state.selectTables = [];
  state.onQuery = null;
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
      { id: 'cd-11', pupilId: 11, kind: 'cooldown', status: 'active', sentAt: new Date('2026-11-12T08:00:00Z'), expiresAt: future, taskAssignment: 'Pause' },
      { id: 't-expired', pupilId: 22, kind: 'timeout', status: 'active', sentAt: new Date('2026-11-12T07:00:00Z'), expiresAt: past, taskAssignment: 'Abgelaufen' },
      { id: 'cd-22', pupilId: 22, kind: 'cooldown', status: 'resolved', sentAt: new Date('2026-11-11T07:00:00Z'), expiresAt: past, taskAssignment: 'Pause' },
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
      { id: 't-stale', pupilId: 11, kind: 'timeout', status: 'active', sentAt: yesterday, expiresAt: null, taskAssignment: 'Gestern' },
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
      { id: 't-today', pupilId: 11, kind: 'timeout', status: 'active', sentAt: new Date(), expiresAt: null, taskAssignment: 'Heute' },
    ];

    const res = await fetchOverview();
    const anna = res.json().pupils.find((p: { id: number }) => p.id === 11);
    expect(anna.activeIncident).toMatchObject({ id: 't-today' });
  });

  it('honours a leadership scope in restricted mode', async () => {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.globalAccess = { isAdmin: true, isHeadmaster: true, teacherId: undefined as never, classIds: null };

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

      expect(
        state.selectTables.filter((t) => t === 'school_classes'),
      ).toHaveLength(1);
      expect(
        state.selectTables.filter((t) => t === 'teaching_assignments'),
      ).toHaveLength(1);

      // Access queries across the entire request (teachers is warm-cached):
      // school_classes runs once and teaching_assignments runs once.
      const accessTables = state.selectTables.filter(
        (t) =>
          t === 'teachers' ||
          t === 'school_classes' ||
          t === 'teaching_assignments' ||
          t === 'timetable_lessons',
      );
      accessCounts[n] = accessTables.length;
      totalSelectCounts[n] = state.selectTables.length;
    }

    // Deduplicated access queries: 1 school_classes + 1 teaching_assignments
    expect(accessCounts[10]).toBe(2);
    expect(accessCounts[20]).toBe(2);
    expect(totalSelectCounts[10]).toBe(totalSelectCounts[20]);
  });

  it('executes in at most 2 concurrent database waves without re-querying school_classes or teaching_assignments', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.useRealGuards = true;
    invalidateTeacherCache();

    state.teachers = [{ id: 101, shortName: 'BEH', fullName: 'Behavior Teacher', active: true }];
    state.classes = [
      { id: 1, name: '1a', grade: 1, headTeacher1: null, headTeacher2: null },
      { id: 2, name: '2b', grade: 2, headTeacher1: null, headTeacher2: null },
    ];
    state.teachingAssignments = [
      { id: 1, teacherId: 101, classId: 1, subjectCode: 'D', subjectName: 'Deutsch' },
      { id: 2, teacherId: 101, classId: 2, subjectCode: 'M', subjectName: 'Mathematik' },
    ];
    state.pupils = [
      { id: 11, fullName: 'Anna Muster', classId: 1, className: '1a', grade: 1 },
      { id: 22, fullName: 'Bert Beispiel', classId: 2, className: '2b', grade: 2 },
    ];
    await getTeacher(101);
    state.selectTables = [];

    // Track sequential waves: every query in a wave starts before any query in that wave
    // resolves (15ms delay). A new wave begins only when inFlight drops to 0.
    let inFlight = 0;
    let waveCount = 0;
    const waves: string[][] = [];
    state.onQuery = async (table, method) => {
      if (inFlight === 0) {
        waveCount += 1;
        waves.push([]);
      }
      inFlight += 1;
      waves[waveCount - 1].push(method === 'selectDistinctOn' ? `${table}:distinctOn` : table);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
    };

    const res = await fetchOverview('teacher');
    expect(res.statusCode).toBe(200);
    expect(waveCount).toBe(2);
    expect(waves[0]).toEqual(expect.arrayContaining(['school_classes', 'teaching_assignments']));
    expect(waves[1]).toEqual(
      expect.arrayContaining([
        'pupils',
        'final_ranks',
        'behavior_cards',
        'timeout_incidents',
        'timeout_incidents:distinctOn',
      ]),
    );
    expect(state.selectTables.filter((t) => t === 'school_classes')).toHaveLength(1);
    expect(state.selectTables.filter((t) => t === 'teaching_assignments')).toHaveLength(1);
  });

  it('skips teaching_assignments query for admin in restricted mode while still querying school_classes once', async () => {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.useRealGuards = true;
    state.classes = [{ id: 1, name: '1a', grade: 1, headTeacher1: null, headTeacher2: null }];
    state.pupils = [{ id: 11, fullName: 'Anna Muster', classId: 1, className: '1a', grade: 1 }];
    state.selectTables = [];

    const res = await fetchOverview('admin');
    expect(res.statusCode).toBe(200);
    expect(state.selectTables.filter((t) => t === 'school_classes')).toHaveLength(1);
    expect(state.selectTables.filter((t) => t === 'teaching_assignments')).toHaveLength(0);
  });

  it('matches effectiveCardDemotionSteps across null confirmedAt, post-confirmation cards, round boundaries, and cooldown cards', async () => {
    const {
      effectiveCardDemotionSteps,
      effectiveCardDemotionStepsFromCounts,
      isCardInRound,
    } = await import('../lib/rank-demotion.js');

    const round = {
      startsOn: new Date('2026-10-01T00:00:00Z'),
      endsOn: new Date('2026-12-31T23:59:59Z'),
    };
    const confirmedAt = new Date('2026-11-01T12:00:00Z');

    const cases = [
      {
        name: 'null confirmedAt with pre-round yellow, in-round yellows, red, revoked, and cooldown',
        confirmedAt: null,
        cards: [
          { cardType: 'yellow', createdAt: new Date('2026-09-15T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-10-10T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-10-12T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-10-14T08:00:00Z'), revokedAt: null },
          { cardType: 'red', createdAt: new Date('2026-10-20T08:00:00Z'), revokedAt: null },
          { cardType: 'red', createdAt: new Date('2026-10-21T08:00:00Z'), revokedAt: new Date('2026-10-22T08:00:00Z') },
          { cardType: 'cooldown', createdAt: new Date('2026-10-23T08:00:00Z'), revokedAt: null },
        ],
      },
      {
        name: 'post-confirmation yellow threshold crossing without double-demoting pre-confirm red',
        confirmedAt,
        cards: [
          { cardType: 'red', createdAt: new Date('2026-10-20T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-10-21T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-10-25T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-11-01T12:00:00Z'), revokedAt: null }, // exact boundary = at confirm
          { cardType: 'yellow', createdAt: new Date('2026-11-05T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-11-06T08:00:00Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2026-11-07T08:00:00Z'), revokedAt: null },
        ],
      },
      {
        name: 'post-confirmation red card triggers 1 demotion step',
        confirmedAt,
        cards: [
          { cardType: 'red', createdAt: new Date('2026-11-01T12:00:01Z'), revokedAt: null },
          { cardType: 'yellow', createdAt: new Date('2027-01-05T08:00:00Z'), revokedAt: null }, // after round end
        ],
      },
    ];

    for (const c of cases) {
      const active = c.cards.filter((card) => card.revokedAt == null);
      const confirmMs = c.confirmedAt ? c.confirmedAt.getTime() : null;
      const summary = {
        redCount: active.filter((card) => card.cardType === 'red').length,
        redAfterConfirmCount: active.filter(
          (card) => card.cardType === 'red' && confirmMs !== null && card.createdAt.getTime() > confirmMs,
        ).length,
        yellowInRoundCount: active.filter(
          (card) => card.cardType === 'yellow' && isCardInRound(card.createdAt, round),
        ).length,
        yellowInRoundAtConfirmCount: active.filter(
          (card) =>
            card.cardType === 'yellow' &&
            isCardInRound(card.createdAt, round) &&
            confirmMs !== null &&
            card.createdAt.getTime() <= confirmMs,
        ).length,
      };
      expect(
        effectiveCardDemotionStepsFromCounts(summary, confirmMs !== null),
        c.name,
      ).toBe(effectiveCardDemotionSteps(c.cards, round, c.confirmedAt));
    }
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
