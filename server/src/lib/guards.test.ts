import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const dbState = vi.hoisted(() => ({
  teachers: [] as Array<{ id: number; shortName: string; fullName: string; active: boolean }>,
  schoolClasses: [] as Array<{
    id: number;
    name: string;
    grade: number;
    headTeacher1: string | null;
    headTeacher2: string | null;
  }>,
  teachingAssignments: [] as Array<{
    id: number;
    teacherId: number;
    classId: number;
    subjectCode: string;
    subjectName: string;
  }>,
  timetableLessons: [] as Array<{
    classId: number;
    dayOfWeek: number;
    period: number;
    teacherId: number;
  }>,
  pupils: [] as Array<{
    id: number;
    classId: number;
    fullName: string;
    isArchived: boolean;
  }>,
  pupilSubjectTeachers: [] as Array<{
    classId: number;
    subjectCode: string;
    pupilId: number;
    teacherId: number;
  }>,
  selectTables: [] as string[],
  throwOnTable: null as string | null,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const dialect = new PgDialect();

  function makeSelectBuilder() {
    let source: unknown = null;
    let whereExpr: SQL | undefined;

    const evaluate = (): unknown[] => {
      const name: string | null = (() => {
        try {
          return getTableName(source as never) as string;
        } catch {
          return null;
        }
      })();
      const params = whereExpr ? dialect.sqlToQuery(whereExpr).params : [];

      if (name && dbState.throwOnTable === name) {
        throw new Error(`simulated db error on ${name}`);
      }

      switch (name) {
        case 'teachers':
          return params.length > 0
            ? dbState.teachers.filter((t) => t.id === params[0])
            : dbState.teachers;
        case 'school_classes':
          return params.length > 0
            ? dbState.schoolClasses.filter((c) => params.includes(c.id))
            : dbState.schoolClasses;
        case 'teaching_assignments':
          if (params.length === 0) return dbState.teachingAssignments;
          if (params.length === 1) {
            return dbState.teachingAssignments.filter((a) => a.teacherId === params[0]);
          }
          return dbState.teachingAssignments.filter(
            (a) => a.teacherId === params[0] && params.slice(1).includes(a.classId),
          );
        case 'timetable_lessons':
          if (params.length >= 3) {
            return dbState.timetableLessons.filter(
              (l) => l.classId === params[0] && l.dayOfWeek === params[1] && l.period === params[2],
            );
          }
          return dbState.timetableLessons;
        case 'pupils': {
          const sqlText = whereExpr ? dialect.sqlToQuery(whereExpr).sql : '';
          if (sqlText.includes('"class_id"') && params.length >= 2) {
            return dbState.pupils.filter((p) => p.id === params[0] && p.classId === params[1]);
          }
          return params.length > 0
            ? dbState.pupils.filter((p) => params.includes(p.id))
            : dbState.pupils;
        }
        case 'pupil_subject_teachers': {
          if (params.length >= 2) {
            return dbState.pupilSubjectTeachers.filter(
              (r) => r.classId === params[0] && r.subjectCode === params[1],
            );
          }
          return dbState.pupilSubjectTeachers;
        }
        default:
          return [];
      }
    };

    const query = {
      from: (table: unknown) => {
        source = table;
        try {
          dbState.selectTables.push(getTableName(table as never));
        } catch {
          dbState.selectTables.push('unknown');
        }
        return query;
      },
      where: (expr: SQL | undefined) => {
        whereExpr = expr;
        return query;
      },
      limit: async (n: number) => evaluate().slice(0, n),
      then: <T>(
        onFulfilled: (value: unknown[]) => T,
        onRejected?: (reason: unknown) => T,
      ) => new Promise<unknown[]>((resolve) => resolve(evaluate())).then(onFulfilled, onRejected),
    };
    return query;
  }

  return {
    ...actual,
    db: {
      select: () => makeSelectBuilder(),
    },
  };
});

import {
  buildSessionGuard,
  canRateSubject,
  findPupilInClass,
  findPupilsInClasses,
  getClassAccess,
  getClassAccessMap,
  getGlobalAccess,
  hasPersistedTeacherActor,
  invalidateClassAccessCache,
  invalidateGuardCaches,
  invalidatePupilCache,
  invalidateRateablePupilIdsCache,
  invalidateTeacherCache,
  isHeadmasterUser,
  kvFieldMatches,
  LW_CLASS_ID,
  mayRecordBehaviourSchoolWide,
  parseIdParam,
  parsePositiveInt,
  parseUuidParam,
  rateablePupilIdsForSubject,
  safeTeacherId,
  type ClassAccess,
  type Identity,
} from './guards.js';

/**
 * Homeroom matching is a security boundary: it decides who may edit a class roster and
 * who may confirm conference ranks. The previous implementation used
 * `field.includes(shortName)`, which granted that authority whenever a teacher's short
 * name happened to be a substring of an unrelated name.
 */
describe('kvFieldMatches', () => {
  const zia = { shortName: 'ZIA', fullName: 'Alfred Zimmermann' };

  it('matches the whole field holding just the short name', () => {
    expect(kvFieldMatches('ZIA', zia)).toBe(true);
    expect(kvFieldMatches('zia', zia)).toBe(true);
  });

  it('matches the whole field holding the full name', () => {
    expect(kvFieldMatches('Alfred Zimmermann', zia)).toBe(true);
  });

  it('matches the parenthesised short code form used by the export', () => {
    expect(kvFieldMatches('Alfred Zimmermann (ZIA)', zia)).toBe(true);
    expect(kvFieldMatches('Alfred Zimmermann (zia)', zia)).toBe(true);
  });

  it('matches when the short code trails the name without parentheses', () => {
    expect(kvFieldMatches('Alfred Zimmermann ZIA', zia)).toBe(true);
  });

  it('matches one teacher out of several in a combined field', () => {
    expect(kvFieldMatches('Alfred Zimmermann (ZIA) / Maria Meier (MED)', zia)).toBe(true);
    expect(kvFieldMatches('Anna Auer / Alfred Zimmermann (ZIA)', zia)).toBe(true);
  });

  // The regression that motivated this module.
  it('does NOT match on an incidental substring', () => {
    const z = { shortName: 'Z', fullName: 'Zoe Ziegler' };
    expect(kvFieldMatches('Karin Ziegler', z)).toBe(false);
    expect(kvFieldMatches('Alfred Zimmermann', z)).toBe(false);
  });

  it('does not match a different teacher', () => {
    expect(kvFieldMatches('Maria Meier (MED)', zia)).toBe(false);
    expect(kvFieldMatches('Bernhard Roth', zia)).toBe(false);
  });

  it('handles empty and null fields', () => {
    expect(kvFieldMatches(null, zia)).toBe(false);
    expect(kvFieldMatches(undefined, zia)).toBe(false);
    expect(kvFieldMatches('', zia)).toBe(false);
    expect(kvFieldMatches('   ', zia)).toBe(false);
  });
});

describe('parseIdParam', () => {
  it('accepts positive integers', () => {
    expect(parseIdParam('42')).toBe(42);
    expect(parseIdParam('7')).toBe(7);
  });

  // NaN previously reached parameterised SQL via route parameters.
  it('rejects non-numeric input instead of forwarding NaN', () => {
    expect(parseIdParam('abc')).toBeNull();
    expect(parseIdParam('')).toBeNull();
    expect(parseIdParam('1 OR 1=1')).toBeNull();
  });

  it('rejects zero and negative values', () => {
    expect(parseIdParam('0')).toBeNull();
    expect(parseIdParam('-5')).toBeNull();
  });

  it('rejects trailing garbage rather than taking the leading integer', () => {
    // parseInt('12abc') === 12, which silently accepted a malformed segment.
    expect(parseIdParam('12abc')).toBeNull();
    expect(parseIdParam('12 13')).toBeNull();
    expect(parseIdParam(' 12')).toBeNull();
  });

  it('rejects unsafe integers', () => {
    expect(parseIdParam('99999999999999999999')).toBeNull();
    // PostgreSQL `integer` identifiers are signed 32-bit values even when a
    // larger request value is still safe to represent in JavaScript.
    expect(parseIdParam('2147483648')).toBeNull();
  });
});

describe('parsePositiveInt', () => {
  it('accepts numbers and valid string integers', () => {
    expect(parsePositiveInt(42)).toBe(42);
    expect(parsePositiveInt('42')).toBe(42);
    expect(parsePositiveInt(1)).toBe(1);
    expect(parsePositiveInt('1')).toBe(1);
  });

  it('rejects floats, zeroes, negatives and non-digit strings', () => {
    expect(parsePositiveInt(0)).toBeNull();
    expect(parsePositiveInt('0')).toBeNull();
    expect(parsePositiveInt(-10)).toBeNull();
    expect(parsePositiveInt('-10')).toBeNull();
    expect(parsePositiveInt(3.14)).toBeNull();
    expect(parsePositiveInt('3.14')).toBeNull();
    expect(parsePositiveInt('1junk')).toBeNull();
    expect(parsePositiveInt(null)).toBeNull();
    expect(parsePositiveInt(undefined)).toBeNull();
    expect(parsePositiveInt({})).toBeNull();
    expect(parsePositiveInt(2147483648)).toBeNull();
  });
});

describe('hasPersistedTeacherActor', () => {
  it('accepts a real teacher id', () => {
    expect(hasPersistedTeacherActor(42)).toBe(true);
    expect(hasPersistedTeacherActor(1)).toBe(true);
  });

  it('rejects every value that must not become a foreign key', () => {
    // 0 is a legal primary key, so persisting it would attach the write to a phantom
    // teacher rather than failing the way a missing actor does.
    expect(hasPersistedTeacherActor(0)).toBe(false);
    expect(hasPersistedTeacherActor(null)).toBe(false);
    expect(hasPersistedTeacherActor(undefined)).toBe(false);
    expect(hasPersistedTeacherActor(-3)).toBe(false);
    expect(hasPersistedTeacherActor(3.5)).toBe(false);
    expect(hasPersistedTeacherActor(Number.NaN)).toBe(false);
    expect(hasPersistedTeacherActor(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('safeTeacherId', () => {
  it('passes a usable id through unchanged', () => {
    expect(safeTeacherId(42)).toBe(42);
  });

  it('collapses unusable ids to null instead of writing a sentinel', () => {
    expect(safeTeacherId(0)).toBeNull();
    expect(safeTeacherId(null)).toBeNull();
    expect(safeTeacherId(undefined)).toBeNull();
    expect(safeTeacherId(Number.NaN)).toBeNull();
  });
});

describe('canRateSubject', () => {
  const baseAccess: ClassAccess = {
    classId: 1,
    exists: true,
    isAdmin: false,
    isHeadmaster: false,
    isKv: false,
    teaches: true,
    isCoreTeacher: true,
    subjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    canRead: true,
    canRecord: true,
    canRate: true,
    canManagePupils: false,
    canRunConference: false,
  };

  it('allows a teacher to write their assigned subject', () => {
    expect(canRateSubject(baseAccess, 'D')).toBe(true);
    expect(canRateSubject(baseAccess, 'sd')).toBe(true); // known alias normalizes to D
  });

  it('rejects writing a subject that is not assigned to the teacher', () => {
    expect(canRateSubject(baseAccess, 'M')).toBe(false);
    expect(canRateSubject(baseAccess, 'E')).toBe(false);
  });

  it('refuses writes if canRate is false', () => {
    const noRateAccess = { ...baseAccess, canRate: false };
    expect(canRateSubject(noRateAccess, 'D')).toBe(false);
  });

  it('allows administrators and headmasters to write any subject', () => {
    const adminAccess = { ...baseAccess, isAdmin: true, subjects: [] };
    expect(canRateSubject(adminAccess, 'D')).toBe(true);
    expect(canRateSubject(adminAccess, 'M')).toBe(true);

    const headmasterAccess = { ...baseAccess, isHeadmaster: true, subjects: [] };
    expect(canRateSubject(headmasterAccess, 'D')).toBe(true);
    expect(canRateSubject(headmasterAccess, 'M')).toBe(true);
  });

  it('never treats an unknown subject as rateable, even for school leadership', () => {
    const adminAccess = { ...baseAccess, isAdmin: true, subjects: [] };
    const headmasterAccess = { ...baseAccess, isHeadmaster: true, subjects: [] };
    expect(canRateSubject(adminAccess, 'Astronomie')).toBe(false);
    expect(canRateSubject(headmasterAccess, 'constructor')).toBe(false);
  });

  it('limits a KV without a teaching assignment to assigned subjects only', () => {
    const kvWithoutAssignment = {
      ...baseAccess,
      isKv: true,
      teaches: false,
      subjects: [],
    };
    expect(canRateSubject(kvWithoutAssignment, 'D')).toBe(false);

    const kvWithGermanAssignment = {
      ...kvWithoutAssignment,
      subjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }],
    };
    expect(canRateSubject(kvWithGermanAssignment, 'SD')).toBe(true);
    expect(canRateSubject(kvWithGermanAssignment, 'M')).toBe(false);
  });
});

describe('getGlobalAccess fail-closed policy (Task 2.1)', () => {
  it('grants unrestricted classIds: null to administrator', async () => {
    const access = await getGlobalAccess({ role: 'admin' });
    expect(access.isAdmin).toBe(true);
    expect(access.classIds).toBeNull();
  });

  it('fails closed for non-admin user without linked teacherId', async () => {
    const access = await getGlobalAccess({ role: 'teacher', teacherId: undefined });
    expect(access.isAdmin).toBe(false);
    expect(access.isHeadmaster).toBe(false);
    expect(access.classIds).toEqual([]);
  });

  it('fails closed for pupil account', async () => {
    const access = await getGlobalAccess({ role: 'pupil' } as any);
    expect(access.isAdmin).toBe(false);
    expect(access.isHeadmaster).toBe(false);
    expect(access.classIds).toEqual([]);
  });
});
describe('mayRecordBehaviourSchoolWide', () => {
  it('allows all staff roles when the school enables the policy', () => {
    for (const role of ['teacher', 'head_teacher', 'admin'] as const) {
      expect(mayRecordBehaviourSchoolWide({ role }, true)).toBe(true);
    }
  });

  it('never grants cross-class behaviour to pupils', () => {
    expect(mayRecordBehaviourSchoolWide({ role: 'pupil' }, true)).toBe(false);
  });

  it('is inert when the policy is disabled, role regardless', () => {
    for (const role of ['teacher', 'head_teacher', 'admin'] as const) {
      expect(mayRecordBehaviourSchoolWide({ role }, false)).toBe(false);
    }
  });
});

describe('parseUuidParam', () => {
  it('accepts a canonical uuid in either case', () => {
    expect(parseUuidParam('00000000-0000-0000-0000-000000000000')).toBe(
      '00000000-0000-0000-0000-000000000000',
    );
    expect(parseUuidParam('ABCDEF01-2345-6789-ABCD-EF0123456789')).toBe(
      'ABCDEF01-2345-6789-ABCD-EF0123456789',
    );
  });

  it('rejects the 36-character strings the old length check accepted', () => {
    // `/^[0-9a-f-]{36}$/i` matched these, PostgreSQL then raised 22P02 and the handler
    // answered 500 instead of 400.
    expect(parseUuidParam('-'.repeat(36))).toBeNull();
    expect(parseUuidParam('abcdef0123456789abcdef0123456789abcd')).toBeNull();
    expect(parseUuidParam('00000000-0000-0000-0000-00000000000')).toBeNull();
    expect(parseUuidParam('00000000-0000-0000-0000-0000000000000')).toBeNull();
    expect(parseUuidParam('zzzzzzzz-0000-0000-0000-000000000000')).toBeNull();
  });

  it('rejects non-strings', () => {
    expect(parseUuidParam(undefined)).toBeNull();
    expect(parseUuidParam(42)).toBeNull();
  });
});

describe('isHeadmasterUser fails closed on role', () => {
  // `isHeadmasterUser` takes the persisted row, not the narrower matching shape.
  const headmaster = { id: 1, shortName: 'SLC', fullName: 'Schulleitung', active: true };

  it('grants the capability to the administrator and the SLC/MED short names', () => {
    expect(isHeadmasterUser({ role: 'admin' }, null)).toBe(true);
    expect(isHeadmasterUser({ role: 'teacher', teacherId: 1 }, headmaster)).toBe(true);
    expect(isHeadmasterUser({ role: 'head_teacher', teacherId: 1 }, headmaster)).toBe(true);
  });

  it('never grants it to a pupil account, even when linked to the headmaster row', () => {
    // The user table allows role 'pupil' with a teacher_id. Before this, the headmaster
    // branch ran before the pupil rejection, so such a row received school-wide reads,
    // ratings, conference rights and account administration.
    expect(isHeadmasterUser({ role: 'pupil', teacherId: 1 }, headmaster)).toBe(false);
  });
});

describe('buildSessionGuard durable identity', () => {
  function fakeReply() {
    const calls: Array<{ status?: number; body?: unknown; clearedCookie?: boolean }> = [];
    const reply = {
      status(code: number) {
        calls.push({ status: code });
        return reply;
      },
      send(body: unknown) {
        calls.push({ body });
        return reply;
      },
      clearCookie() {
        calls.push({ clearedCookie: true });
        return reply;
      },
    };
    return { reply: reply as never, calls };
  }

  /**
   * The hook's `this` is bound to the Fastify instance, which these unit tests deliberately
   * do not build (no database, no routes). Calling through a plain function type keeps the
   * call site honest about what is exercised: the guard's own decisions.
   */
  function runGuard(
    guard: ReturnType<typeof buildSessionGuard>,
    request: unknown,
    reply: unknown,
  ): Promise<void> {
    return (
      guard as unknown as (
        req: unknown,
        res: unknown,
        done: () => void,
      ) => Promise<void>
    )(request, reply, () => {});
  }

  it('ends the session when the durable teacher link differs from the token', async () => {
    // The account-administration gate runs in preValidation and resolves SLC/MED from the
    // token's teacherId, so a re-linked account kept that capability for the whole token
    // lifetime while the handlers used the refreshed id.
    const guard = buildSessionGuard(async () => ({
      sessionVersion: 3,
      mustChangePassword: false,
      teacherActive: true,
      role: 'teacher',
      teacherId: 77,
    }));
    const { reply, calls } = fakeReply();
    const request = {
      authUser: { id: 'u1', username: 'u1', role: 'teacher', teacherId: 5, sessionVersion: 3 },
      method: 'GET',
      url: '/api/classes',
    };

    await runGuard(guard, request, reply);

    expect(calls).toContainEqual({ status: 401 });
  });

  it('lets a matching identity through and refreshes it in place', async () => {
    const guard = buildSessionGuard(async () => ({
      sessionVersion: 3,
      mustChangePassword: false,
      teacherActive: true,
      role: 'teacher',
      teacherId: 5,
    }));
    const { reply, calls } = fakeReply();
    const request = {
      authUser: { id: 'u1', username: 'u1', role: 'teacher', teacherId: 5, sessionVersion: 3 },
      method: 'GET',
      url: '/api/classes',
    };

    await runGuard(guard, request, reply);

    expect(calls).toEqual([]);
  });

  describe('viewAs actor leadership privileges', () => {
    const targetState = {
      sessionVersion: 2,
      mustChangePassword: false,
      teacherActive: true,
      role: 'teacher',
      teacherId: 10,
      teacherShortName: 'LOM',
    };

    function viewAsRequest(act = 'actor-1') {
      return {
        authUser: {
          id: 'target-1',
          username: 'target_teacher',
          role: 'teacher',
          teacherId: 10,
          sessionVersion: 2,
          viewAs: true,
          act,
          actSessionVersion: 1,
        },
        method: 'GET',
        url: '/api/auth/me',
      };
    }

    it('allows an active admin actor even when teacherActive is false', async () => {
      const guard = buildSessionGuard(async (userId) =>
        userId === 'actor-1'
          ? { sessionVersion: 1, mustChangePassword: false, teacherActive: false, role: 'admin', teacherId: 1, teacherShortName: 'ADM' }
          : targetState,
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toEqual([]);
    });

    it('allows a headmaster actor via teacherShortName (SLC/MED)', async () => {
      for (const shortName of ['SLC', 'MED', ' slc ', 'med']) {
        const guard = buildSessionGuard(async (userId) =>
          userId === 'actor-1'
            ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, role: 'head_teacher', teacherId: 183, teacherShortName: shortName }
            : targetState,
        );
        const { reply, calls } = fakeReply();
        await runGuard(guard, viewAsRequest(), reply);
        expect(calls).toEqual([]);
      }
    });

    it('falls back to lookupTeacher when teacherShortName is omitted on actorState', async () => {
      const guard = buildSessionGuard(
        async (userId) =>
          userId === 'actor-1'
            ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, role: 'teacher', teacherId: 183 }
            : targetState,
        async (teacherId) =>
          teacherId === 183
            ? { id: 183, shortName: 'MED', fullName: 'Maria Meier', active: true }
            : null,
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toEqual([]);
    });

    it('ends the session with 401 when the actor is demoted from admin to a regular teacher', async () => {
      const guard = buildSessionGuard(
        async (userId) =>
          userId === 'actor-1'
            ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, role: 'teacher', teacherId: 42 }
            : targetState,
        async () => ({ id: 42, shortName: 'ZIA', fullName: 'Alfred Zimmermann', active: true }),
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toContainEqual({ clearedCookie: true });
      expect(calls).toContainEqual({ status: 401 });
      expect(calls).toContainEqual({ body: { error: 'Nicht authentifiziert' } });
    });

    it('ends the session with 401 when the actor is re-linked away from SLC/MED', async () => {
      const guard = buildSessionGuard(async (userId) =>
        userId === 'actor-1'
          ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, role: 'head_teacher', teacherId: 42, teacherShortName: 'ZIA' }
          : targetState,
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toContainEqual({ clearedCookie: true });
      expect(calls).toContainEqual({ status: 401 });
    });

    it('ends the session with 401 when the actor role is pupil even if linked to SLC', async () => {
      const guard = buildSessionGuard(async (userId) =>
        userId === 'actor-1'
          ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, role: 'pupil', teacherId: 183, teacherShortName: 'SLC' }
          : targetState,
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toContainEqual({ clearedCookie: true });
      expect(calls).toContainEqual({ status: 401 });
    });

    it('fails closed with 401 when the actor role is missing', async () => {
      const guard = buildSessionGuard(async (userId) =>
        userId === 'actor-1'
          ? { sessionVersion: 1, mustChangePassword: false, teacherActive: true, teacherShortName: 'SLC' }
          : targetState,
      );
      const { reply, calls } = fakeReply();
      await runGuard(guard, viewAsRequest(), reply);
      expect(calls).toContainEqual({ clearedCookie: true });
      expect(calls).toContainEqual({ status: 401 });
    });
  });
});

/**
 * Structural pins for the two fail-closed rules in guards.ts that cannot be
 * driven end-to-end here (both need PostgreSQL):
 *  - getClassAccess must refuse pupil-role accounts BEFORE deriving KV /
 *    teaches privileges from a linked teacher row.
 *  - findPupilInClass must reject archived pupils unless the caller opts in.
 */
describe('guards.ts fail-closed structure', () => {
  const source = readFileSync(new URL('./guards.ts', import.meta.url), 'utf8');

  it('getClassAccess returns the zeroed base for pupils before any KV derivation', () => {
    const pupilGuard = source.indexOf("if (user.role === 'pupil') return base;");
    const kvDerivation = source.indexOf('base.isKv =');
    expect(pupilGuard).toBeGreaterThan(-1);
    expect(kvDerivation).toBeGreaterThan(-1);
    expect(pupilGuard).toBeLessThan(kvDerivation);
  });

  it('findPupilInClass rejects archived pupils by default', () => {
    expect(source).toContain('if (row.isArchived && !opts?.allowArchived) return undefined;');
  });
});

describe('getClassAccessMap authorization parity with getClassAccess', () => {
  const ALL_CLASS_IDS = [1, 2, 3, LW_CLASS_ID, 888] as const;

  beforeEach(() => {
    invalidateTeacherCache();
    dbState.selectTables = [];
    dbState.teachers = [
      { id: 10, shortName: 'SLC', fullName: 'Schulleitung Chef', active: true },
      { id: 20, shortName: 'KVA', fullName: 'Karin KV', active: true },
      { id: 30, shortName: 'COR', fullName: 'Clara Core', active: true },
      { id: 40, shortName: 'NON', fullName: 'Nora NonCore', active: true },
    ];
    dbState.schoolClasses = [
      { id: 1, name: '1A', grade: 1, headTeacher1: 'Karin KV (KVA)', headTeacher2: null },
      {
        id: 2,
        name: '2B',
        grade: 2,
        headTeacher1: 'Schulleitung Chef (SLC)',
        headTeacher2: 'Karin KV (KVA)',
      },
      { id: 3, name: '3C', grade: 3, headTeacher1: 'Someone Else (OTH)', headTeacher2: null },
      { id: LW_CLASS_ID, name: 'LW', grade: 0, headTeacher1: null, headTeacher2: null },
    ];
    dbState.teachingAssignments = [
      // Headmaster teaches M in class 2
      { id: 1, teacherId: 10, classId: 2, subjectCode: 'M', subjectName: 'Mathematik' },
      // KV teaches D (via alias SD and canonical D to test dedup) in class 2, but NOT in class 1
      { id: 2, teacherId: 20, classId: 2, subjectCode: 'SD', subjectName: 'Deutsch' },
      { id: 3, teacherId: 20, classId: 2, subjectCode: 'D', subjectName: 'Deutsch' },
      // Core teacher teaches E in class 2
      { id: 4, teacherId: 30, classId: 2, subjectCode: 'E', subjectName: 'Englisch' },
      // Non-core teacher teaches MUS and BSP in class 2
      { id: 5, teacherId: 40, classId: 2, subjectCode: 'MUS', subjectName: 'Musik' },
      { id: 6, teacherId: 40, classId: 2, subjectCode: 'BSP', subjectName: 'Bewegung und Sport' },
    ];
    // Monday period 2 (09:00 local): teacher 30 is on Lernwerkstatt duty.
    dbState.timetableLessons = [
      { classId: LW_CLASS_ID, dayOfWeek: 1, period: 2, teacherId: 30 },
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function assertParity(user: Identity, classIds: readonly number[] = ALL_CLASS_IDS) {
    const batched = await getClassAccessMap(user, classIds);
    const uniqueIds = Array.from(new Set(classIds));
    expect(batched.size).toBe(uniqueIds.length);
    for (const cid of uniqueIds) {
      const single = await getClassAccess(user, cid);
      expect(batched.get(cid)).toEqual(single);
    }
    return batched;
  }

  it('returns an empty map with zero queries when classIds is empty', async () => {
    const map = await getClassAccessMap({ role: 'teacher', teacherId: 30 }, []);
    expect(map.size).toBe(0);
    expect(dbState.selectTables).toEqual([]);
  });

  it('deduplicates classIds and matches getClassAccess', async () => {
    const map = await assertParity({ role: 'teacher', teacherId: 30 }, [2, 2, 3, 2, 888, 888]);
    expect(Array.from(map.keys())).toEqual([2, 3, 888]);
  });

  it('matches getClassAccess for admin and short-circuits before querying teaching_assignments', async () => {
    const admin: Identity = { role: 'admin' };
    dbState.selectTables = [];
    const map = await getClassAccessMap(admin, ALL_CLASS_IDS);
    expect(dbState.selectTables).toEqual(['school_classes']);

    for (const cid of ALL_CLASS_IDS) {
      expect(map.get(cid)).toEqual(await getClassAccess(admin, cid));
    }
    expect(map.get(1)).toMatchObject({
      exists: true,
      isAdmin: true,
      isHeadmaster: true,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: true,
      canRunConference: true,
      subjects: [],
    });
    expect(map.get(888)).toMatchObject({ exists: false, canRead: false, canRecord: false });
  });

  it('matches getClassAccess for headmaster (SLC) without querying timetable_lessons', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 16, 9, 0)); // Monday 09:00 (period 2)

    const headmaster: Identity = { role: 'head_teacher', teacherId: 10 };
    dbState.selectTables = [];
    const map = await getClassAccessMap(headmaster, ALL_CLASS_IDS);
    expect(dbState.selectTables).not.toContain('timetable_lessons');

    for (const cid of ALL_CLASS_IDS) {
      expect(map.get(cid)).toEqual(await getClassAccess(headmaster, cid));
    }
    expect(map.get(2)).toMatchObject({
      exists: true,
      isHeadmaster: true,
      isKv: true,
      teaches: true,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: false,
      canRunConference: true,
    });
  });

  it('matches getClassAccess for KV without assignment and KV with assignment', async () => {
    const kv: Identity = { role: 'head_teacher', teacherId: 20 };
    const map = await assertParity(kv);

    // Class 1: KV without teaching_assignments row
    expect(map.get(1)).toMatchObject({
      exists: true,
      isKv: true,
      teaches: false,
      isCoreTeacher: false,
      subjects: [],
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: true,
      canRunConference: false,
    });
    // Class 2: KV with teaching_assignments (SD + D deduplicated to D)
    expect(map.get(2)).toMatchObject({
      exists: true,
      isKv: true,
      teaches: true,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: true,
      canRunConference: false,
    });
    expect(map.get(2)?.subjects).toHaveLength(1);
    expect(map.get(2)?.subjects[0]?.code).toBe('D');
  });

  it('matches getClassAccess for core teacher, non-core teacher, unlinked teacher, and pupil', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 16, 22, 0)); // Outside school hours

    const coreMap = await assertParity({ role: 'teacher', teacherId: 30 });
    expect(coreMap.get(2)).toMatchObject({
      teaches: true,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: false,
      canRunConference: false,
    });

    const nonCoreMap = await assertParity({ role: 'teacher', teacherId: 40 });
    expect(nonCoreMap.get(2)).toMatchObject({
      teaches: true,
      isCoreTeacher: false,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: false,
      canRunConference: false,
    });

    const unlinkedMap = await assertParity({ role: 'teacher', teacherId: undefined });
    expect(unlinkedMap.get(2)).toMatchObject({
      exists: true,
      canRead: false,
      canRecord: false,
      canRate: false,
      canManagePupils: false,
      canRunConference: false,
    });

    const pupilMap = await assertParity({ role: 'pupil' });
    expect(pupilMap.get(2)).toMatchObject({
      exists: true,
      canRead: false,
      canRecord: false,
      canRate: false,
      canManagePupils: false,
      canRunConference: false,
    });

    // Pupil linked to headmaster teacherId still fails closed
    const linkedPupilMap = await assertParity({ role: 'pupil', teacherId: 10 });
    expect(linkedPupilMap.get(2)).toMatchObject({
      exists: true,
      isHeadmaster: false,
      canRead: false,
      canRecord: false,
      canRate: false,
      canManagePupils: false,
      canRunConference: false,
    });
  });

  it('matches getClassAccess for LW_CLASS_ID during and outside a duty slot and checks duty at most once', async () => {
    const dutyTeacher: Identity = { role: 'teacher', teacherId: 30 };
    const offDutyTeacher: Identity = { role: 'teacher', teacherId: 40 };

    // During Monday period 2 (teacher 30 on duty)
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 16, 9, 0));

    dbState.selectTables = [];
    const dutyMap = await getClassAccessMap(dutyTeacher, [1, 2, 3, LW_CLASS_ID, LW_CLASS_ID]);
    expect(dbState.selectTables.filter((t) => t === 'timetable_lessons')).toHaveLength(1);
    for (const cid of [1, 2, 3, LW_CLASS_ID]) {
      expect(dutyMap.get(cid)).toEqual(await getClassAccess(dutyTeacher, cid));
    }
    expect(dutyMap.get(LW_CLASS_ID)).toMatchObject({
      exists: true,
      canRead: true,
      canRecord: false,
      canRate: false,
    });
    // Duty slot must NOT leak read access to unrelated classes in the same batch
    expect(dutyMap.get(3)?.canRead).toBe(false);

    const offDutyMap = await assertParity(offDutyTeacher);
    expect(offDutyMap.get(LW_CLASS_ID)).toMatchObject({
      exists: true,
      canRead: false,
      canRecord: false,
      canRate: false,
    });

    // Outside school hours (Monday 22:00): duty teacher loses LW read access and timetable_lessons is not queried
    vi.setSystemTime(new Date(2026, 10, 16, 22, 0));
    dbState.selectTables = [];
    const afterHoursMap = await getClassAccessMap(dutyTeacher, [2, LW_CLASS_ID]);
    expect(dbState.selectTables).not.toContain('timetable_lessons');
    expect(afterHoursMap.get(LW_CLASS_ID)).toEqual(await getClassAccess(dutyTeacher, LW_CLASS_ID));
    expect(afterHoursMap.get(LW_CLASS_ID)?.canRead).toBe(false);
  });
});

describe('findPupilsInClasses batch lookup parity with findPupilInClass', () => {
  beforeEach(() => {
    invalidateGuardCaches();
    dbState.throwOnTable = null;
    dbState.selectTables = [];
    dbState.pupils = [
      { id: 1, classId: 10, fullName: 'Anna Active', isArchived: false },
      { id: 2, classId: 10, fullName: 'Ben Archived', isArchived: true },
      { id: 3, classId: 20, fullName: 'Clara OtherClass', isArchived: false },
    ];
  });

  it('returns an empty map with zero queries when targets is empty', async () => {
    const map = await findPupilsInClasses([]);
    expect(map.size).toBe(0);
    expect(dbState.selectTables).toEqual([]);
  });

  it('matches findPupilInClass for active, archived, wrong-class, and missing pupils in a single query', async () => {
    const targets = [
      { pupilId: 1, classId: 10 },
      { pupilId: 2, classId: 10 }, // archived
      { pupilId: 3, classId: 10 }, // wrong class (belongs to 20)
      { pupilId: 999, classId: 10 }, // missing
    ];

    dbState.selectTables = [];
    const batched = await findPupilsInClasses(targets);
    expect(dbState.selectTables).toEqual(['pupils']);

    for (const target of targets) {
      const single = await findPupilInClass(target.pupilId, target.classId);
      const fromBatch = batched.get(target.pupilId);
      expect(fromBatch && fromBatch.classId === target.classId ? fromBatch : undefined).toEqual(
        single,
      );
    }
    expect(batched.has(1)).toBe(true);
    expect(batched.has(2)).toBe(false);
    expect(batched.has(3)).toBe(false);
    expect(batched.has(999)).toBe(false);
  });

  it('respects allowArchived: true and executes a single query for 60 pupils', async () => {
    dbState.pupils = Array.from({ length: 60 }, (_, idx) => ({
      id: idx + 1,
      classId: idx < 30 ? 10 : 20,
      fullName: `Pupil ${idx + 1}`,
      isArchived: idx === 0,
    }));
    const targets = dbState.pupils.map((p) => ({ pupilId: p.id, classId: p.classId }));

    dbState.selectTables = [];
    const activeOnly = await findPupilsInClasses(targets);
    expect(dbState.selectTables).toEqual(['pupils']);
    expect(activeOnly.size).toBe(59);
    expect(activeOnly.has(1)).toBe(false);

    dbState.selectTables = [];
    const withArchived = await findPupilsInClasses(targets, { allowArchived: true });
    expect(dbState.selectTables).toEqual(['pupils']);
    expect(withArchived.size).toBe(60);
    expect(withArchived.has(1)).toBe(true);
  });
});

describe('short-TTL guard caches and invalidation helpers', () => {
  beforeEach(() => {
    invalidateGuardCaches();
    dbState.throwOnTable = null;
    dbState.selectTables = [];
    dbState.teachers = [
      { id: 30, shortName: 'COR', fullName: 'Clara Core', active: true },
    ];
    dbState.schoolClasses = [
      { id: 2, name: '2B', grade: 2, headTeacher1: null, headTeacher2: null },
    ];
    dbState.teachingAssignments = [
      { id: 1, teacherId: 30, classId: 2, subjectCode: 'D', subjectName: 'Deutsch' },
    ];
    dbState.pupils = [
      { id: 10, classId: 2, fullName: 'Anna Active', isArchived: false },
      { id: 11, classId: 2, fullName: 'Ben Archived', isArchived: true },
    ];
    dbState.pupilSubjectTeachers = [
      { classId: 2, subjectCode: 'D', pupilId: 10, teacherId: 30 },
    ];
  });

  afterEach(() => {
    dbState.throwOnTable = null;
    vi.useRealTimers();
  });

  it('caches getClassAccess for 30s, does not cache DB errors, and clears on invalidation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00.000Z'));
    const user: Identity = { role: 'teacher', teacherId: 30 };

    // Transient DB error must not be cached
    dbState.throwOnTable = 'school_classes';
    await expect(getClassAccess(user, 2)).rejects.toThrow('simulated db error');
    dbState.throwOnTable = null;

    dbState.selectTables = [];
    const first = await getClassAccess(user, 2);
    expect(first.canRate).toBe(true);
    expect(dbState.selectTables.length).toBeGreaterThan(0);

    // Warm hit executes 0 queries
    dbState.selectTables = [];
    const second = await getClassAccess(user, 2);
    expect(second).toEqual(first);
    expect(dbState.selectTables).toEqual([]);

    // Explicit invalidation forces a fresh DB read
    dbState.teachingAssignments = [];
    invalidateClassAccessCache();
    const afterInvalidation = await getClassAccess(user, 2);
    expect(afterInvalidation.canRate).toBe(false);
    expect(dbState.selectTables).toContain('school_classes');

    // Advancing past 30s TTL also expires cache
    dbState.teachingAssignments = [
      { id: 1, teacherId: 30, classId: 2, subjectCode: 'D', subjectName: 'Deutsch' },
    ];
    vi.advanceTimersByTime(30_001);
    dbState.selectTables = [];
    const afterExpiry = await getClassAccess(user, 2);
    expect(afterExpiry.canRate).toBe(true);
    expect(dbState.selectTables).toContain('school_classes');
  });

  it('caches findPupilInClass for 30s while preserving allowArchived filtering on every hit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00.000Z'));

    // Warm cache via allowArchived: true (like CELL_FOCUS)
    dbState.selectTables = [];
    const archivedVisible = await findPupilInClass(11, 2, { allowArchived: true });
    expect(archivedVisible?.id).toBe(11);
    expect(dbState.selectTables).toEqual(['pupils']);

    // Subsequent allowArchived: false call hits cache (0 queries) and still rejects archived pupil
    dbState.selectTables = [];
    const archivedRejected = await findPupilInClass(11, 2, { allowArchived: false });
    expect(archivedRejected).toBeUndefined();
    expect(dbState.selectTables).toEqual([]);

    // Archiving pupil 10 + invalidatePupilCache immediately takes effect
    expect((await findPupilInClass(10, 2))?.id).toBe(10);
    dbState.pupils[0]!.isArchived = true;
    invalidatePupilCache(10, 2);
    dbState.selectTables = [];
    expect(await findPupilInClass(10, 2)).toBeUndefined();
    expect(dbState.selectTables).toEqual(['pupils']);
    expect((await findPupilInClass(10, 2, { allowArchived: true }))?.id).toBe(10);
  });

  it('caches rateablePupilIdsForSubject for 30s and clears immediately on invalidation', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00.000Z'));
    const access = await getClassAccess({ role: 'teacher', teacherId: 30 }, 2);

    dbState.selectTables = [];
    const first = await rateablePupilIdsForSubject(access, 30, 2, 'D');
    expect(first).toEqual(new Set([10]));
    expect(dbState.selectTables).toEqual(['pupil_subject_teachers']);

    // Warm hit executes 0 queries
    dbState.selectTables = [];
    const second = await rateablePupilIdsForSubject(access, 30, 2, 'D');
    expect(second).toEqual(new Set([10]));
    expect(dbState.selectTables).toEqual([]);

    // Invalidating clears stale subject-group entry immediately
    dbState.pupilSubjectTeachers = [
      { classId: 2, subjectCode: 'D', pupilId: 10, teacherId: 30 },
      { classId: 2, subjectCode: 'D', pupilId: 11, teacherId: 30 },
    ];
    invalidateRateablePupilIdsCache(2);
    dbState.selectTables = [];
    const refreshed = await rateablePupilIdsForSubject(access, 30, 2, 'D');
    expect(refreshed).toEqual(new Set([10, 11]));
    expect(dbState.selectTables).toEqual(['pupil_subject_teachers']);
  });
});
