import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { invalidateTeacherCache } from '../lib/guards.js';

interface TeacherFixture {
  id: number;
  shortName: string;
  fullName: string;
  active: boolean;
}

interface AssignmentFixture {
  id: number;
  teacherId: number;
  classId: number;
  subjectCode: string;
  subjectName: string;
}

interface TimetableLessonFixture {
  id: number;
  teacherId: number;
  classId: number;
  dayOfWeek: number;
  period: number;
  subjectCode: string;
  room: string | null;
}

const state = vi.hoisted(() => ({
  teachers: [] as TeacherFixture[],
  teachingAssignments: [] as AssignmentFixture[],
  timetableLessons: [] as TimetableLessonFixture[],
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
    let whereExpr: unknown;
    let limitCount: number | null = null;
    let offsetCount = 0;

    const rows = (): unknown[] => {
      const name = tableName(source);
      const params = whereExpr ? dialect.sqlToQuery(whereExpr as never).params : [];
      let result: unknown[] = [];
      switch (name) {
        case 'teachers':
          result =
            params.length > 0 ? state.teachers.filter((t) => t.id === params[0]) : state.teachers;
          break;
        case 'teaching_assignments':
          if (params.length === 0) {
            result = state.teachingAssignments;
          } else if (params.length === 1) {
            result = state.teachingAssignments.filter((a) => a.teacherId === params[0]);
          } else {
            result = state.teachingAssignments.filter(
              (a) => a.teacherId === params[0] && params.slice(1).includes(a.classId),
            );
          }
          break;
        case 'timetable_lessons':
          if (params.length === 1) {
            result = state.timetableLessons.filter((l) => l.teacherId === params[0]);
          } else if (params.length >= 2) {
            result = state.timetableLessons.filter(
              (l) => l.teacherId === params[0] && l.dayOfWeek === params[1],
            );
          } else {
            result = state.timetableLessons;
          }
          break;
        default:
          result = [];
      }

      const sliced = result.slice(offsetCount);
      return limitCount !== null ? sliced.slice(0, limitCount) : sliced;
    };

    const query = {
      from: (table: unknown) => {
        source = table;
        state.selectTables.push(tableName(table) ?? 'unknown');
        return query;
      },
      where: (expr?: unknown) => {
        whereExpr = expr;
        return query;
      },
      orderBy: () => query,
      limit: (n: number) => {
        limitCount = n;
        return query;
      },
      offset: (n: number) => {
        offsetCount = n;
        return query;
      },
      // biome-ignore lint/suspicious/noThenProperty: drizzle query builders are thenable
      then: <T>(resolve: (value: unknown[]) => T) => Promise.resolve(rows()).then(resolve),
    };
    return query;
  }

  return { ...actual, db: { select: () => makeSelectBuilder() } };
});

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-timetable-tests',
  CORS_ALLOWED_ORIGINS: '',
};

let app: FastifyInstance;
let savedEnvironment: NodeJS.ProcessEnv;

interface TokenPayload {
  id?: string;
  username?: string;
  role: 'admin' | 'head_teacher' | 'teacher' | 'pupil';
  teacherId?: number;
  viewAs?: boolean;
  act?: string;
  actUsername?: string;
  actSessionVersion?: number;
}

function signToken(payload: TokenPayload): string {
  return app.jwt.sign({
    id: payload.id ?? `user-${payload.role}-${payload.teacherId ?? 'none'}`,
    username: payload.username ?? payload.role,
    role: payload.role,
    teacherId: payload.teacherId,
    mustChangePassword: false,
    sessionVersion: 0,
    ...(payload.viewAs
      ? {
          viewAs: true,
          act: payload.act ?? 'leader-1',
          actUsername: payload.actUsername ?? 'slc',
          actSessionVersion: payload.actSessionVersion ?? 0,
        }
      : {}),
  });
}

function seedFixtures(): void {
  state.teachers = [
    { id: 42, shortName: 'MUS', fullName: 'Max Muster', active: true },
    { id: 99, shortName: 'KOL', fullName: 'Klara Kollegin', active: true },
    { id: 77, shortName: 'EXT', fullName: 'Erika Extern', active: true },
    { id: 10, shortName: 'SLC', fullName: 'Schulleitung', active: true },
  ];
  state.teachingAssignments = [
    { id: 1, teacherId: 42, classId: 1, subjectCode: 'D', subjectName: 'Deutsch' },
    { id: 2, teacherId: 99, classId: 1, subjectCode: 'M', subjectName: 'Mathematik' },
    { id: 3, teacherId: 77, classId: 2, subjectCode: 'E', subjectName: 'Englisch' },
  ];
  state.timetableLessons = [
    { id: 101, teacherId: 42, classId: 1, dayOfWeek: 1, period: 2, subjectCode: 'D', room: '101' },
    { id: 102, teacherId: 42, classId: 1, dayOfWeek: 1, period: 3, subjectCode: 'D', room: '101' },
    { id: 201, teacherId: 99, classId: 1, dayOfWeek: 1, period: 2, subjectCode: 'M', room: '102' },
    { id: 301, teacherId: 77, classId: 2, dayOfWeek: 1, period: 2, subjectCode: 'E', room: '201' },
  ];
  state.selectTables = [];
  invalidateTeacherCache();
}

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  const { buildServer } = await import('../index.js');
  app = await buildServer(async (userId) => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
    ...(userId === 'leader-1' ? { role: 'head_teacher' as const, teacherShortName: 'SLC' } : {}),
  }));
  await app.ready();
  seedFixtures();
}, 30_000);

afterAll(async () => {
  await app?.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnvironment)) delete process.env[key];
  }
  Object.assign(process.env, savedEnvironment);
});

afterEach(() => {
  seedFixtures();
});

describe('GET /api/timetable/current', () => {
  it('rejects a pupil account linked to an active teacherId with 403', async () => {
    const token = signToken({
      id: '00000000-0000-4000-8000-000000000042',
      username: 'pupil_linked',
      role: 'pupil',
      teacherId: 42,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('Der Stundenplan ist für Lehrkräfte freigegeben.');
    expect(state.selectTables).toEqual([]);
  });

  it('rejects a pupil account with no teacherId with 403', async () => {
    const token = signToken({ role: 'pupil' });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(state.selectTables).toEqual([]);
  });

  it('rejects a pupil account with 403 even when query parameters are invalid', async () => {
    const token = signToken({ role: 'pupil', teacherId: 42 });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=99&period=bad',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(state.selectTables).toEqual([]);
  });

  it('returns the current and next lesson for a teacher with a linked teacherId', async () => {
    const token = signToken({ role: 'teacher', teacherId: 42 });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.isTeacher).toBe(true);
    expect(body.currentLesson?.id).toBe(101);
    expect(body.nextLesson?.id).toBe(102);
    expect(body.weekLessonsCount).toBe(2);
  });

  it('returns isTeacher: false for a staff account without a linked teacherId', async () => {
    const token = signToken({ role: 'admin' });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.isTeacher).toBe(false);
    expect(body.currentLesson).toBeNull();
    expect(body.todayLessons).toEqual([]);
  });

  it('allows head_teacher and viewAs sessions impersonating a teacher', async () => {
    const headToken = signToken({ role: 'head_teacher', teacherId: 10 });
    const headRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(headRes.statusCode).toBe(200);

    const viewAsToken = signToken({ role: 'teacher', teacherId: 42, viewAs: true });
    const viewAsRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/current?day=1&period=2',
      headers: { authorization: `Bearer ${viewAsToken}` },
    });
    expect(viewAsRes.statusCode).toBe(200);
    expect(viewAsRes.json().currentLesson?.id).toBe(101);
  });
});

describe('GET /api/timetable/teacher/:teacherId', () => {
  it('rejects a pupil linked to teacherId 42 when requesting their linked self timetable', async () => {
    const token = signToken({
      id: '00000000-0000-4000-8000-000000000042',
      username: 'pupil_linked',
      role: 'pupil',
      teacherId: 42,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/42',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('Der Stundenplan ist für Lehrkräfte freigegeben.');
    expect(state.selectTables).toEqual([]);
  });

  it('rejects a pupil linked to teacherId 42 when requesting a colleague timetable', async () => {
    const token = signToken({
      id: '00000000-0000-4000-8000-000000000042',
      username: 'pupil_linked',
      role: 'pupil',
      teacherId: 42,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/99',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(state.selectTables).toEqual([]);
  });

  it('rejects a pupil with no teacherId and rejects invalid params with 403', async () => {
    const token = signToken({ role: 'pupil' });

    const validParamRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/42',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(validParamRes.statusCode).toBe(403);

    const invalidParamRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/not-an-id',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(invalidParamRes.statusCode).toBe(403);
    expect(state.selectTables).toEqual([]);
  });

  it('allows a teacher to read their own timetable and a shared-class colleague, but not an unrelated teacher', async () => {
    const token = signToken({ role: 'teacher', teacherId: 42 });

    const selfRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/42',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(selfRes.statusCode).toBe(200);
    expect(selfRes.json()).toHaveLength(2);

    const sharedColleagueRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/99',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(sharedColleagueRes.statusCode).toBe(200);
    expect(sharedColleagueRes.json()).toHaveLength(1);

    const unrelatedRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/77',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(unrelatedRes.statusCode).toBe(403);
  });

  it('allows headmaster (head_teacher) and admin to read any teacher timetable', async () => {
    const headToken = signToken({ role: 'head_teacher', teacherId: 10 });
    const headRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/77',
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.json()).toHaveLength(1);

    const adminToken = signToken({ role: 'admin' });
    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/timetable/teacher/77',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.json()).toHaveLength(1);
  });
});
