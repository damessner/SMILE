import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { buildSessionGuard, canRateSubject, getGlobalAccess, hasPersistedTeacherActor, isHeadmasterUser, kvFieldMatches, mayRecordBehaviourSchoolWide, parseIdParam, parsePositiveInt, parseUuidParam, safeTeacherId, type ClassAccess } from './guards.js';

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

  // NaN previously reached parameterised SQL via /timetable/teacher/:teacherId.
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
        url: '/api/auth/session',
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
