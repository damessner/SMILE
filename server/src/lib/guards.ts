import type { FastifyReply, FastifyRequest, preHandlerHookHandler, preValidationHookHandler } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  pupils,
  pupilSubjectTeachers,
  schoolClasses,
  teachingAssignments,
  teachers,
  timetableLessons,
} from '../db/schema.js';
import { normalizeKnownSubject, normalizeSubject, type NormalizedSubject } from '../utils/subject.js';
import { currentPeriod } from './period-times.js';
import { clearSessionCookie, getPersistedUserSessionState, isUserForcedToChangePassword, type PersistedUserSessionState } from './session.js';

export type Role = 'admin' | 'head_teacher' | 'teacher' | 'pupil';

/** Shape of a verified JWT payload. Identity always originates here, never from a request body. */
export interface AuthUser {
  id: string;
  username: string;
  role: Role;
  teacherId?: number;
  pupilId?: number;
  mustChangePassword?: boolean;
  sessionVersion?: number;
  /** Read-only impersonation ("Ansehen als"), set by POST /api/auth/view-as. */
  viewAs?: boolean;
  /** User id / username of the account that opened the view (audit attribution). */
  act?: string;
  actUsername?: string;
  /** Session version of the leadership account that opened the view. */
  actSessionVersion?: number;
}

/** The minimal identity projection that authorization helpers need. */
export type Identity = Pick<AuthUser, 'role' | 'teacherId'>;

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
  interface FastifyInstance {
    authenticate: preValidationHookHandler;
    requireRole: (...roles: Role[]) => preValidationHookHandler;
    requireAccountAdministrator: preValidationHookHandler;
    rateLimitLoginMax: number;
    rateLimitLoginWindowSeconds: number;
  }
}

/** Headmaster short names that carry school-wide authority. */
export const HEADMASTER_SHORTNAMES = new Set(['SLC', 'MED']);

/**
 * Returns the authenticated user, or `undefined`. Only ever call this from a handler
 * that already ran `fastify.authenticate` (directly or via a route-level guard).
 */
export function requireAuth(request: FastifyRequest): AuthUser {
  if (!request.authUser) {
    throw new Error('requireAuth() called on an unauthenticated route — add fastify.authenticate to preHandler.');
  }
  return request.authUser;
}

// ---------------------------------------------------------------------------
// Teacher lookup with a short-lived cache (avoids re-querying on every guard call)
// ---------------------------------------------------------------------------

export interface TeacherRow {
  id: number;
  shortName: string;
  fullName: string;
  active: boolean;
}

const teacherCache = new Map<number, { row: TeacherRow | null; expiresAt: number }>();
const TEACHER_CACHE_TTL_MS = 30_000;

export async function getTeacher(teacherId: number): Promise<TeacherRow | null> {
  const cached = teacherCache.get(teacherId);
  if (cached && cached.expiresAt > Date.now()) return cached.row;

  const [row] = await db.select().from(teachers).where(eq(teachers.id, teacherId)).limit(1);
  const result = row ?? null;
  teacherCache.set(teacherId, { row: result, expiresAt: Date.now() + TEACHER_CACHE_TTL_MS });
  return result;
}

export function invalidateTeacherCache(): void {
  teacherCache.clear();
}

export function isHeadmasterUser(user: Identity, teacher?: TeacherRow | null): boolean {
  if (user.role === 'admin') return true;
  // Pupil logins are not wired up, but the data model allows a `users` row with
  // role 'pupil' and a teacher_id. Without this guard such a row linked to SLC/MED would
  // pass every school-wide and account-administration gate before the pupil check in
  // `getGlobalAccess`/`getClassAccess` ever runs. Fail closed on the role, not on the link.
  if (user.role === 'pupil') return false;
  const row = teacher ?? undefined;
  return !!row && HEADMASTER_SHORTNAMES.has(row.shortName.trim().toUpperCase());
}

// ---------------------------------------------------------------------------
// Homeroom (Klassenvorstand) matching
// ---------------------------------------------------------------------------

/**
 * Does a `school_classes.head_teacher_*` field refer to this teacher?
 *
 * The WebUntis export stores several shapes, e.g. "Alfred Zimmermann (ZIA)",
 * "ZIA", "Alfred Zimmermann", "Alfred Zimmermann (ZIA) / Maria Meier (MED)".
 *
 * This deliberately does *not* use a bare substring test. The previous implementation
 * used `field.includes(shortName)`, which granted homeroom authority to any teacher
 * whose short name happened to be a substring of an unrelated name.
 */
export function kvFieldMatches(
  field: string | null | undefined,
  teacher: { shortName: string; fullName: string },
): boolean {
  const raw = field?.trim();
  if (!raw) return false;

  const short = teacher.shortName.trim().toUpperCase();
  const full = teacher.fullName.trim().toUpperCase();
  if (!short && !full) return false;

  // Whole-field match, e.g. "ZIA" or "Alfred Zimmermann".
  const whole = raw.toUpperCase();
  if (whole === short || whole === full) return true;

  // Explicit short codes in parentheses: "Alfred Zimmermann (ZIA)".
  const parenCodes = [...raw.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]!.trim().toUpperCase());
  if (short && parenCodes.includes(short)) return true;

  // Several teachers in one field, separated by /, ; or |.
  const parts = raw.split(/[/;,|]/).map((p) => p.trim().toUpperCase()).filter(Boolean);
  if (parts.some((p) => p === short || p === full)) return true;

  // "Alfred Zimmermann ZIA" — trailing token is the short code.
  const tokens = raw.split(/\s+/).map((t) => t.toUpperCase());
  if (short && tokens[tokens.length - 1] === short) return true;

  return false;
}

// ---------------------------------------------------------------------------
// Class access matrix
// ---------------------------------------------------------------------------

export interface ClassAccess {
  classId: number;
  exists: boolean;
  isAdmin: boolean;
  isHeadmaster: boolean;
  isKv: boolean;
  teaches: boolean;
  isCoreTeacher: boolean;
  subjects: NormalizedSubject[];

  /** Read the pupil roster, their cards and their observation data. */
  canRead: boolean;
  /** Issue behaviour cards and send a pupil to Time-Out. */
  canRecord: boolean;
  /** Write Beobachtungsraster ratings (core subjects only). */
  canRate: boolean;
  /** Add / edit / archive pupils. */
  canManagePupils: boolean;
  /** Lock voting and confirm conference ranks. */
  canRunConference: boolean;
}

/** Class ids a user may act in, for endpoints that operate across classes. */
export interface GlobalAccess {
  isAdmin: boolean;
  isHeadmaster: boolean;
  teacherId?: number;
  /** null = unrestricted (admin/headmaster); otherwise the explicit allowlist. */
classIds: number[] | null;
}

/**
* The Lernwerkstatt "class" — a real `school_classes` row (name `LW`, `grade` 0) that is
* filtered out of the normal class lists in `routes/classes.ts` and used instead as the
* WebSocket room of the Lernwerkstatt. Pupils are never members of it; it exists so the
* duty teacher has one place to be sent live updates.
*/
export const LW_CLASS_ID = 999;

/** True for the administrator and the headmasters (SLC, MED). */
export async function isSchoolLeader(user: Identity): Promise<boolean> {
if (user.role === 'admin') return true;
if (!user.teacherId) return false;
return isHeadmasterUser(user, await getTeacher(user.teacherId));
}


/**
* Does this teacher hold the Lernwerkstatt slot in the period that is running right now?
*
* The duty roster is the timetable itself: `timetable_lessons` carries one LW lesson per
* period (class 999), so "who is in the room" is a lookup rather than a separate table that
* could fall out of step with the plan. Outside the bell schedule this is always false —
* reading a roster at 22:00 must not match Monday's period 10.
*/
export async function hasLwDutySlot(teacherId: number, now: Date = new Date()): Promise<boolean> {
const { dayOfWeek, period, isSchoolHours } = currentPeriod(now);
if (!isSchoolHours) return false;
const rows = await db
.select({ teacherId: timetableLessons.teacherId })
.from(timetableLessons)
.where(
and(
eq(timetableLessons.classId, LW_CLASS_ID),
eq(timetableLessons.dayOfWeek, dayOfWeek),
eq(timetableLessons.period, period),
),
)
.limit(1);
return rows[0]?.teacherId === teacherId;
}

export interface GlobalAccessOptions {
  /**
   * Optional pre-started `school_classes` query promise so callers that already
   * load the class list in the same wave do not query `school_classes` twice.
   */
  schoolClassesPromise?: Promise<
    Array<{
      id: number;
      headTeacher1: string | null;
      headTeacher2: string | null;
    }>
  >;
  /**
   * Optional pre-started `teaching_assignments` query promise for `user.teacherId`
   * so callers that also resolve per-class access (e.g. `getClassAccessMap`) do not
   * query `teaching_assignments` twice.
   */
  teachingAssignmentsPromise?: Promise<
    Array<{
      classId: number;
    }>
  >;
}

export async function getGlobalAccess(
  user: Identity,
  options?: GlobalAccessOptions,
): Promise<GlobalAccess> {
  const teacher = user.teacherId ? await getTeacher(user.teacherId) : null;
  const isAdmin = user.role === 'admin';
  const isHeadmaster = isHeadmasterUser(user, teacher);

  if (isAdmin || isHeadmaster) {
    return { isAdmin, isHeadmaster, teacherId: user.teacherId, classIds: null };
  }

  // Non-admin accounts without a linked teacher row and pupils receive an empty scope
  if (!user.teacherId || user.role === 'pupil') {
    return { isAdmin: false, isHeadmaster: false, teacherId: user.teacherId, classIds: [] };
  }

  // Fetch assigned classes and homeroom metadata concurrently.
  const [assignments, allClasses] = await Promise.all([
    options?.teachingAssignmentsPromise ??
      db
        .select({ classId: teachingAssignments.classId })
        .from(teachingAssignments)
        .where(eq(teachingAssignments.teacherId, user.teacherId)),
    options?.schoolClassesPromise ?? db.select().from(schoolClasses),
  ]);

  const classIds = Array.from(new Set(assignments.map((a) => a.classId)));

  // Homeroom heads may act in their own class even without a teaching assignment row.
  for (const cls of allClasses) {
    if (
      teacher &&
      (kvFieldMatches(cls.headTeacher1, teacher) || kvFieldMatches(cls.headTeacher2, teacher))
    ) {
      classIds.push(cls.id);
    }
  }

  return {
    isAdmin,
    isHeadmaster,
    teacherId: user.teacherId,
    classIds: Array.from(new Set(classIds)),
  };
}

export type SchoolClassAccessRow = Pick<
  typeof schoolClasses.$inferSelect,
  'headTeacher1' | 'headTeacher2'
>;

export type TeachingAssignmentSubjectRow = Pick<
  typeof teachingAssignments.$inferSelect,
  'subjectName' | 'subjectCode'
>;
/**
 * Pure builder for {@link ClassAccess} from preloaded rows. Shared by {@link getClassAccess}
 * and {@link getClassAccessMap} so single-class and batched lookups cannot drift.
 */
export function buildClassAccess(
  user: Identity,
  classId: number,
  cls: SchoolClassAccessRow | null | undefined,
  teacher: TeacherRow | null,
  assignments: readonly TeachingAssignmentSubjectRow[],
  isLwDuty: boolean,
): ClassAccess {
  const base: ClassAccess = {
    classId,
    exists: false,
    isAdmin: false,
    isHeadmaster: false,
    isKv: false,
    teaches: false,
    isCoreTeacher: false,
    subjects: [],
    canRead: false,
    canRecord: false,
    canRate: false,
    canManagePupils: false,
    canRunConference: false,
  };

  if (!cls) return base;

  base.exists = true;
  // Pupil logins are not wired up, but the data model allows a `users` row with
  // role 'pupil' linked to a teacher row. Fail closed HERE, before any KV /
  // teaches / headmaster derivation: handlers that grant on `isKv` or issuer
  // identity directly (not via canRecord) must never see a pupil account
  // carrying staff privileges. Mirrors the isHeadmasterUser pupil guard.
  if (user.role === 'pupil') return base;
  base.isAdmin = user.role === 'admin';
  if (base.isAdmin) {
    return {
      ...base,
      isHeadmaster: true,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canManagePupils: true,
      canRunConference: true,
    };
  }

  base.isHeadmaster = isHeadmasterUser(user, teacher);
  if (teacher) {
    base.isKv =
      kvFieldMatches(cls.headTeacher1, teacher) || kvFieldMatches(cls.headTeacher2, teacher);
  }

  if (user.teacherId) {
    base.teaches = assignments.length > 0;
    base.subjects = Array.from(
      new Map(
        assignments.map((a) => {
          const n = normalizeSubject(a.subjectCode || a.subjectName);
          return [n.code, n];
        }),
      ).values(),
    );
    base.isCoreTeacher = base.subjects.some((s) => s.isCoreSmile);
  }

  // Headmasters see and may rate every class; homeroom heads and assigned teachers
  // are scoped to the classes they are actually responsible for.
  if (base.isHeadmaster) {
    return {
      ...base,
      isCoreTeacher: true,
      canRead: true,
      canRecord: true,
      canRate: true,
      canRunConference: true,
    };
  }

  const isResponsible = base.teaches || base.isKv;
  return {
    ...base,
    canRead: isResponsible || isLwDuty,
    canRecord: isResponsible,
    canRate: isResponsible,
    canManagePupils: base.isKv,
    /*
      Conference mode is reserved for the Schulleitung (SLC, MED) by school decision.

      Homeroom heads previously received this via `canRunConference: base.isKv`, which
      let them lock voting and confirm formal ranks for their class. Hiding the button
      alone would not have stopped that — the endpoints would still have accepted the
      call — so the restriction is enforced here as well as in the UI.
    */
    canRunConference: false,
  };
}

/**
 * Resolve everything a handler needs to make an authorization decision for one class,
 * in a fixed number of queries. Prefer this over ad-hoc checks so the rules stay in one place.
 */
export async function getClassAccess(user: Identity, classId: number): Promise<ClassAccess> {
  const [cls] = await db.select().from(schoolClasses).where(eq(schoolClasses.id, classId)).limit(1);
  if (!cls) return buildClassAccess(user, classId, null, null, [], false);

  if (user.role === 'admin') {
    return buildClassAccess(user, classId, cls, null, [], false);
  }

  const teacher = user.teacherId ? await getTeacher(user.teacherId) : null;
  const assignments = user.teacherId
    ? await db
        .select({
          subjectName: teachingAssignments.subjectName,
          subjectCode: teachingAssignments.subjectCode,
        })
        .from(teachingAssignments)
        .where(
          and(
            eq(teachingAssignments.teacherId, user.teacherId),
            eq(teachingAssignments.classId, classId),
          ),
        )
    : [];

  const isHeadmaster = isHeadmasterUser(user, teacher);
  const isLwDuty =
    !isHeadmaster && user.role !== 'pupil' && classId === LW_CLASS_ID && user.teacherId
      ? await hasLwDutySlot(user.teacherId)
      : false;

  return buildClassAccess(user, classId, cls, teacher, assignments, isLwDuty);
}

export interface ClassAccessMapOptions {
  /**
   * Optional preloaded `school_classes` rows (or promise) so callers that already
   * queried `school_classes` do not execute a duplicate query.
   */
  schoolClasses?:
    | ReadonlyArray<{
        id: number;
        headTeacher1: string | null;
        headTeacher2: string | null;
      }>
    | Promise<
        ReadonlyArray<{
          id: number;
          headTeacher1: string | null;
          headTeacher2: string | null;
        }>
      >;
  /**
   * Optional preloaded `teaching_assignments` rows (or promise) for `user.teacherId`
   * so callers that already queried `teaching_assignments` do not execute a duplicate query.
   */
  teachingAssignments?:
    | ReadonlyArray<{
        classId: number;
        subjectName: string;
        subjectCode: string;
      }>
    | Promise<
        ReadonlyArray<{
          classId: number;
          subjectName: string;
          subjectCode: string;
        }>
      >;
}

/**
 * Batch version of {@link getClassAccess} for endpoints that resolve permissions across
 * multiple classes (e.g. `GET /api/classes`, `GET /api/behavior/overview`).
 *
 * Uses at most one `school_classes` query, one `teaching_assignments` query, one cached
 * `getTeacher` lookup, and (only when `LW_CLASS_ID` is requested by a non-leadership staff
 * member) one `hasLwDutySlot` check — regardless of how many class IDs are passed.
 */
export async function getClassAccessMap(
  user: Identity,
  classIds: readonly number[],
  options?: ClassAccessMapOptions,
): Promise<Map<number, ClassAccess>> {
  const uniqueClassIds = Array.from(new Set(classIds));
  const result = new Map<number, ClassAccess>();
  if (uniqueClassIds.length === 0) return result;
  const uniqueClassIdSet = new Set(uniqueClassIds);

  const classRows = options?.schoolClasses
    ? (await options.schoolClasses).filter((row) => uniqueClassIdSet.has(row.id))
    : await db
        .select()
        .from(schoolClasses)
        .where(inArray(schoolClasses.id, uniqueClassIds));
  const classById = new Map(classRows.map((row) => [row.id, row]));

  if (user.role === 'admin' || classById.size === 0) {
    for (const classId of uniqueClassIds) {
      result.set(
        classId,
        buildClassAccess(user, classId, classById.get(classId) ?? null, null, [], false),
      );
    }
    return result;
  }

  const teacher = user.teacherId ? await getTeacher(user.teacherId) : null;
  const assignmentsByClassId = new Map<number, TeachingAssignmentSubjectRow[]>();
  if (user.teacherId) {
    const assignmentRows = options?.teachingAssignments
      ? (await options.teachingAssignments).filter((row) => uniqueClassIdSet.has(row.classId))
      : await db
          .select({
            classId: teachingAssignments.classId,
            subjectName: teachingAssignments.subjectName,
            subjectCode: teachingAssignments.subjectCode,
          })
          .from(teachingAssignments)
          .where(
            and(
              eq(teachingAssignments.teacherId, user.teacherId),
              inArray(teachingAssignments.classId, uniqueClassIds),
            ),
          );
    for (const row of assignmentRows) {
      const list = assignmentsByClassId.get(row.classId);
      if (list) {
        list.push(row);
      } else {
        assignmentsByClassId.set(row.classId, [row]);
      }
    }
  }

  const isHeadmaster = isHeadmasterUser(user, teacher);
  const isLwDuty =
    !isHeadmaster &&
    user.role !== 'pupil' &&
    Boolean(user.teacherId) &&
    classById.has(LW_CLASS_ID)
      ? await hasLwDutySlot(user.teacherId!)
      : false;

  for (const classId of uniqueClassIds) {
    result.set(
      classId,
      buildClassAccess(
        user,
        classId,
        classById.get(classId) ?? null,
        teacher,
        assignmentsByClassId.get(classId) ?? [],
        classId === LW_CLASS_ID ? isLwDuty : false,
      ),
    );
  }

  return result;
}

/**
 * Decides whether a caller may submit ratings for a specific subject in a class.
 *
 * Class-level `access.canRate` must be true first.
 * Administrative users and school leadership (headmasters) may rate any subject.
 * Ordinary teachers may only rate subjects assigned to them in that class.
 */
export function canRateSubject(access: ClassAccess, subjectCode: string): boolean {
  if (!access.canRate) return false;
  const knownSubject = normalizeKnownSubject(subjectCode);
  if (!knownSubject) return false;
  if (access.isAdmin || access.isHeadmaster) return true;
  return access.subjects.some((s) => s.code === knownSubject.code);
}

/**
 * Pupil-level scope for subjects that are taught in split groups.
 *
 * `pupil_subject_teachers` is the WebUntis pupil-group mapping. The client already
 * filters a grouped subject to the teacher's own pupils, but the API previously
 * authorised only "teacher of this class and subject" and let that teacher write
 * any pupil in the class. When the mapping contains rows for the class/subject we
 * enforce the same subset server-side. If the table has no rows for that pair
 * (fresh install before the WebUntis import), class+subject authorisation remains
 * the fallback.
 *
 * Returns `null` for unrestricted users (admin/headmaster), otherwise the set of
 * pupil ids this teacher may write in that subject.
 */
export async function rateablePupilIdsForSubject(
  access: ClassAccess,
  teacherId: number | null | undefined,
  classId: number,
  subjectCode: string,
): Promise<Set<number> | null> {
  if (access.isAdmin || access.isHeadmaster) return null;

  const known = normalizeKnownSubject(subjectCode);
  if (!known || !hasPersistedTeacherActor(teacherId)) return new Set<number>();

  const rows = await db
    .select({
      pupilId: pupilSubjectTeachers.pupilId,
      teacherId: pupilSubjectTeachers.teacherId,
    })
    .from(pupilSubjectTeachers)
    .where(
      and(
        eq(pupilSubjectTeachers.classId, classId),
        eq(pupilSubjectTeachers.subjectCode, known.code),
      ),
    );

  if (rows.length === 0) return null;
  return new Set(rows.filter((row) => row.teacherId === teacherId).map((row) => row.pupilId));
}

/** True when this teacher may write this pupil in this class/subject. */
export async function canRatePupilSubject(
  access: ClassAccess,
  teacherId: number | null | undefined,
  pupilId: number,
  classId: number,
  subjectCode: string,
): Promise<boolean> {
  const allowed = await rateablePupilIdsForSubject(access, teacherId, classId, subjectCode);
  return allowed === null || allowed.has(pupilId);
}

// ---------------------------------------------------------------------------
// Pupil / class consistency
// ---------------------------------------------------------------------------

export interface PupilLookup {
  id: number;
  classId: number;
  fullName: string;
  isArchived: boolean;
}

/**
 * Fetch a pupil and assert it actually belongs to `classId`.
 *
 * Every write endpoint accepts `pupilId` and `classId` from the request body. Without
 * this check a caller can file a card against a pupil of one class while crediting
 * another, which silently corrupts the per-class rank aggregations.
 *
 * Archived pupils are rejected by default: they are invisible on every roster
 * (there is no unarchive path) yet still counted in pupil-wide aggregates and
 * notifications, so a new official write on them would land nowhere visible.
 * Correction paths that must keep working on an already-filed record (card
 * note edit, time-out delete) pass `{ allowArchived: true }` explicitly.
 */
export async function findPupilInClass(
  pupilId: number,
  classId: number,
  opts?: { allowArchived?: boolean },
): Promise<PupilLookup | undefined> {
  const [row] = await db
    .select({
      id: pupils.id,
      classId: pupils.classId,
      fullName: pupils.fullName,
      isArchived: pupils.isArchived,
    })
    .from(pupils)
    .where(and(eq(pupils.id, pupilId), eq(pupils.classId, classId)))
    .limit(1);
  if (!row) return undefined;
  if (row.isArchived && !opts?.allowArchived) return undefined;
  return row;
}

export async function getPupil(pupilId: number): Promise<PupilLookup | undefined> {
  const [row] = await db
    .select({
      id: pupils.id,
      classId: pupils.classId,
      fullName: pupils.fullName,
      isArchived: pupils.isArchived,
    })
    .from(pupils)
    .where(eq(pupils.id, pupilId))
    .limit(1);
  return row;
}

// ---------------------------------------------------------------------------
// Route-level guard factories
// ---------------------------------------------------------------------------

/** The canonical `authenticate` preValidation hook. Populates `request.authUser`. */
export function buildAuthenticate(jwtVerify: (request: FastifyRequest) => Promise<unknown>): preValidationHookHandler {
  const handler: preValidationHookHandler = async function authenticate(request, reply) {
    try {
      const payload = (await jwtVerify(request)) as AuthUser;
      const mustChange = Boolean(payload.mustChangePassword || isUserForcedToChangePassword(String(payload.id)));
      request.authUser = {
        id: String(payload.id),
        username: payload.username,
        role: payload.role,
        teacherId: payload.teacherId,
        pupilId: payload.pupilId,
        mustChangePassword: mustChange,
        sessionVersion: Number.isSafeInteger(payload.sessionVersion) && (payload.sessionVersion ?? 0) >= 0
          ? payload.sessionVersion
          : 0,
        viewAs: payload.viewAs === true,
        act: typeof payload.act === 'string' ? payload.act : undefined,
        actUsername: typeof payload.actUsername === 'string' ? payload.actUsername : undefined,
        actSessionVersion: Number.isSafeInteger(payload.actSessionVersion) && (payload.actSessionVersion ?? 0) >= 0
          ? payload.actSessionVersion
          : undefined,
      };
    } catch {
      await reply.status(401).send({ error: 'Nicht authentifiziert' });
    }
  };
  return handler;
}

/**
 * Builds a role gate. Runs authentication first so `request.authUser` is guaranteed
 * to be populated when the role check happens.
 */
export function buildRequireRole(
  jwtVerify: (request: FastifyRequest) => Promise<unknown>,
): (...roles: Role[]) => preValidationHookHandler {
  return (...roles: Role[]) => {
    const handler: preValidationHookHandler = async function requireRole(request, reply) {
      // Authenticate inline rather than composing handlers, so there is one code path
      // that can populate `request.authUser`.
      try {
        const payload = (await jwtVerify(request)) as AuthUser;
        const mustChange = Boolean(payload.mustChangePassword || isUserForcedToChangePassword(String(payload.id)));
        request.authUser = {
          id: String(payload.id),
          username: payload.username,
          role: payload.role,
        teacherId: payload.teacherId,
        pupilId: payload.pupilId,
        mustChangePassword: mustChange,
        sessionVersion: Number.isSafeInteger(payload.sessionVersion) && (payload.sessionVersion ?? 0) >= 0
          ? payload.sessionVersion
          : 0,
        viewAs: payload.viewAs === true,
        act: typeof payload.act === 'string' ? payload.act : undefined,
        actUsername: typeof payload.actUsername === 'string' ? payload.actUsername : undefined,
        actSessionVersion: Number.isSafeInteger(payload.actSessionVersion) && (payload.actSessionVersion ?? 0) >= 0
          ? payload.actSessionVersion
          : undefined,
        };
      } catch {
        await reply.status(401).send({ error: 'Nicht authentifiziert' });
        return;
      }
      if (!request.authUser || !roles.includes(request.authUser.role)) {
        await reply.status(403).send({
          error: 'Für diese Aktion fehlt Ihnen die Berechtigung.',
        });
      }
    };
    return handler;
  };
}

/**
 * Builds the account-administration gate (credential handover, forced password
 * resets). Administrators and the school leadership (SLC/MED) may manage accounts;
 * the capability was administrator-only until the 2026-10-12 decision. Runs
 * authentication inline like `buildRequireRole`, so `request.authUser` is populated
 * before the role decision.
 */
export function buildRequireAccountAdministrator(
  jwtVerify: (request: FastifyRequest) => Promise<unknown>,
  lookupTeacher: typeof getTeacher = getTeacher,
): preValidationHookHandler {
  const handler: preValidationHookHandler = async function requireAccountAdministrator(request, reply) {
    // Authenticate inline rather than composing handlers, so there is one code path
    // that can populate `request.authUser`.
    try {
      const payload = (await jwtVerify(request)) as AuthUser;
      const mustChange = Boolean(payload.mustChangePassword || isUserForcedToChangePassword(String(payload.id)));
      request.authUser = {
        id: String(payload.id),
        username: payload.username,
        role: payload.role,
        teacherId: payload.teacherId,
        pupilId: payload.pupilId,
        mustChangePassword: mustChange,
        sessionVersion: Number.isSafeInteger(payload.sessionVersion) && (payload.sessionVersion ?? 0) >= 0
          ? payload.sessionVersion
          : 0,
        viewAs: payload.viewAs === true,
        act: typeof payload.act === 'string' ? payload.act : undefined,
        actUsername: typeof payload.actUsername === 'string' ? payload.actUsername : undefined,
        actSessionVersion: Number.isSafeInteger(payload.actSessionVersion) && (payload.actSessionVersion ?? 0) >= 0
          ? payload.actSessionVersion
          : undefined,
      };
    } catch {
      await reply.status(401).send({ error: 'Nicht authentifiziert' });
      return;
    }
    const user = request.authUser;
    if (!user) {
      await reply.status(401).send({ error: 'Nicht authentifiziert' });
      return;
    }
    const isAdmin = user.role === 'admin';
    const teacher = !isAdmin && user.teacherId ? await lookupTeacher(user.teacherId) : null;
    if (!isAdmin && !isHeadmasterUser(user, teacher)) {
      await reply.status(403).send({ error: 'Für diese Aktion fehlt Ihnen die Berechtigung.' });
      return;
    }
  };
  return handler;
}

async function hasViewAsActorAuthority(
  actorState: PersistedUserSessionState,
  lookupTeacher: typeof getTeacher,
): Promise<boolean> {
  if (actorState.role === 'admin') return true;
  if (actorState.role !== 'teacher' && actorState.role !== 'head_teacher') return false;

  let shortName = actorState.teacherShortName;
  if (shortName === undefined && actorState.teacherId != null) {
    try {
      const teacher = await lookupTeacher(actorState.teacherId);
      shortName = teacher?.shortName ?? null;
    } catch {
      shortName = null;
    }
  }

  return typeof shortName === 'string' && HEADMASTER_SHORTNAMES.has(shortName.trim().toUpperCase());
}

/**
 * Compare the verified JWT against durable account state after schema validation
 * and before every authenticated handler. A reset-pending account may reach only
 * the password-change endpoint; it must not keep reading pupil data on an old cookie.
 */
export function buildSessionGuard(
  readSessionState: typeof getPersistedUserSessionState = getPersistedUserSessionState,
  lookupTeacher: typeof getTeacher = getTeacher,
): preHandlerHookHandler {
  return async function validateSessionVersion(request, reply) {
    const user = request.authUser;
    if (!user) return;

    const state = await readSessionState(user.id);
    if (!state) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }

    const tokenVersion = user.sessionVersion;
    if (!Number.isSafeInteger(tokenVersion) || (tokenVersion as number) < 0) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }

    user.sessionVersion = state.sessionVersion;
    user.mustChangePassword = state.mustChangePassword;

    // A role mismatch means the token was minted for a capability the account no
    // longer holds. Refreshing user.role below is not enough on its own: the
    // admin-only gates (requireRole, requireAccountAdministrator) run in
    // preValidation, before this preHandler, and they decide on the token's role.
    // The handlers behind them do not re-check the durable role, so a demoted
    // administrator would keep reaching admin routes - backup export, restore,
    // credential minting - with the stale claim for the rest of the token lifetime
    // (up to 8 h). A role change therefore ends the session and forces a fresh
    // login; the durable role is never a downgrade applied after the decision.
    //
    // state.role is optional only for test doubles (see PersistedUserSessionState);
    // the production query always selects it.
    if (state.role !== undefined && state.role !== user.role) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }

    // The account-administration gate runs in preValidation and decides on the token's
    // teacherId (it resolves SLC/MED short names from it), so a re-linked account must
    // re-authenticate for the same reason a demoted one does. Without this the handlers
    // below would run with the refreshed teacherId while the gate that admitted them used
    // the old one - and a credential-minting route would attribute the new credential to
    // an identity that never passed the check.
    if (state.teacherId !== undefined && (state.teacherId ?? undefined) !== user.teacherId) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }

    // Role and teacher linkage are durable account state, not claims to trust for
    // the whole token lifetime. A reassigned teacher must lose the old assignment
    // on the next request, not after an 8-hour expiry.
    if (
      state.role === 'admin' ||
      state.role === 'head_teacher' ||
      state.role === 'teacher' ||
      state.role === 'pupil'
    ) {
      user.role = state.role;
    }
    if (state.teacherId !== undefined) user.teacherId = state.teacherId ?? undefined;
    if (state.pupilId !== undefined) user.pupilId = state.pupilId ?? undefined;

    // "Ansehen als": the token belongs to the impersonated account, but every write is
    // refused. Only the stop route may POST. Placed before the deactivation and
    // mustChangePassword gates on purpose: the request is authenticated by the
    // leadership account, the target may still be on a start password, and nothing can be
    // written from this view anyway.
    if (user.viewAs) {
      const viewAsPathname = (request.url ?? '').split('?', 1)[0];
      const isStopRoute = request.method === 'POST' && viewAsPathname === '/api/auth/view-as/stop';
      const isReadOnlyMethod = request.method === 'GET' || request.method === 'HEAD';
      if (!isReadOnlyMethod && !isStopRoute) {
        return reply.status(403).send({
          error: 'Ansicht als Lehrkraft ist schreibgeschützt.',
          code: 'VIEW_AS_READ_ONLY',
        });
      }
      if (tokenVersion !== state.sessionVersion) {
        clearSessionCookie(reply);
        return reply.status(401).send({ error: 'Nicht authentifiziert' });
      }

      // Revoking or demoting the leader who opened the view must also end the
      // read-only view. The target's own state is not enough: the token carries the
      // actor's identity only for audit attribution.
      if (!user.act || !Number.isSafeInteger(user.actSessionVersion)) {
        clearSessionCookie(reply);
        return reply.status(401).send({ error: 'Nicht authentifiziert' });
      }
      const actorState = await readSessionState(user.act);
      const actorDeactivated = actorState?.teacherActive === false && actorState?.role !== 'admin';
      if (
        !actorState ||
        actorState.sessionVersion !== user.actSessionVersion ||
        actorDeactivated ||
        !(await hasViewAsActorAuthority(actorState, lookupTeacher))
      ) {
        clearSessionCookie(reply);
        return reply.status(401).send({ error: 'Nicht authentifiziert' });
      }
      return;
    }

    // Deactivation is enforced here, not only at login. `teachers.active` used to be
    // consulted once in the login handler, so an account disabled afterwards kept full
    // access until its token expired (up to 8 h). Admins are exempt: their placeholder
    // teacher rows are `active: false` by design (migration 0002).
    if (state.teacherActive === false && user.role !== 'admin') {
      clearSessionCookie(reply);
      return reply.status(403).send({
        error: 'Dieses Konto wurde deaktiviert. Bitte wenden Sie sich an die Schulleitung.',
        code: 'ACCOUNT_DEACTIVATED',
      });
    }

    if (state.mustChangePassword) {
      const pathname = (request.url ?? '').split('?', 1)[0];
      const isPasswordChangeRoute =
        request.method === 'POST' && pathname === '/api/auth/password';
      const isAuthStatusRoute =
        (request.method === 'GET' && (pathname === '/api/auth/me' || pathname === '/api/auth/session')) ||
        (request.method === 'POST' && pathname === '/api/auth/logout');

      if (isPasswordChangeRoute) {
        return;
      }

      if (isAuthStatusRoute) {
        if (tokenVersion !== state.sessionVersion) {
          clearSessionCookie(reply);
          return reply.status(401).send({ error: 'Nicht authentifiziert' });
        }
        return;
      }

      return reply.status(403).send({
        error: 'Bitte setzen Sie zuerst ein neues Passwort.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }

    if (tokenVersion !== state.sessionVersion) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }
  };
}

// ---------------------------------------------------------------------------
// Reply helpers — consistent status codes and German messages
// ---------------------------------------------------------------------------

/**
 * Re-exported from session.ts so route modules have a single import for the
 * authorization surface.
 */
export {
  assertPasswordCurrent,
  markUserMustChangePassword,
  clearUserMustChangePassword,
  isUserForcedToChangePassword,
} from './session.js';

/** True when the rank string is one of the three valid ranks. */
export { isRank } from './ranking.js';

export async function forbid(reply: FastifyReply, message?: string): Promise<FastifyReply> {
  return reply.status(403).send({ error: message ?? 'Für diese Aktion fehlt Ihnen die Berechtigung.' });
}

export async function badRequest(reply: FastifyReply, message: string): Promise<FastifyReply> {
  return reply.status(400).send({ error: message });
}

/** Strict positive-integer route param: digits only, no sign, whitespace or trailing text. */
const POSITIVE_INT = /^[1-9][0-9]{0,14}$/;
export const MAX_POSTGRES_INTEGER = 2_147_483_647;

/**
 * Parse a positive integer route param.
 *
 * Strict rather than `parseInt`: `parseInt('1 OR 1=1')` returns 1, so a malformed or
 * injected-looking segment would previously have been silently accepted as a valid id
 * and forwarded to the database. Rejecting anything that is not entirely digits turns
 * that class of input into a clean 400.
 */
export function parseIdParam(value: string, _fieldName?: string): number | null {
  if (typeof value !== 'string' || !POSITIVE_INT.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > MAX_POSTGRES_INTEGER) return null;
  return parsed;
}

/** Canonical 8-4-4-4-12 hexadecimal UUID. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parse a UUID route param.
 *
 * The previous check was `/^[0-9a-f-]{36}$/i`, which accepts 36 hyphens (or any string of
 * hex digits and hyphens of that length). PostgreSQL then rejected the cast with 22P02 and
 * the handler answered 500 instead of 400, so a malformed id looked like a server fault.
 */
export function parseUuidParam(value: unknown): string | null {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

/**
 * May this account record behaviour consequences in classes it is not assigned to?
 *
 * `getClassAccess().canRecord` answers "is this teacher responsible for this class".
 * Supervision and break duty need a second question: "may this member of staff act
 * on behaviour anywhere in the school?". That is deliberately a narrow capability:
 * it is used only by the card and Time-Out write paths, never to widen reads,
 * ratings, conference rights or roster management. Pupils are excluded, and an
 * account without a persisted teacher actor is refused later by the actor check.
 *
 * Kept pure (the config value is passed in) so the policy is unit-testable without a
 * server or database.
 */
export function mayRecordBehaviourSchoolWide(
  user: Pick<AuthUser, 'role'> | Identity,
  enabled: boolean,
): boolean {
  if (!enabled) return false;
  return user.role === 'teacher' || user.role === 'head_teacher' || user.role === 'admin';
}

/**
 * Is this a usable `teacher_id` foreign key?
 *
 * `teacherId` reaches the write paths from the session, and older code substituted
 * `0` for "unknown teacher". Zero is a perfectly valid primary key, so writing it
 * would attach ratings/ownership to a phantom teacher row instead of failing. Every
 * actor check funnels through here so the HTTP route and the WebSocket path agree.
 */
export function hasPersistedTeacherActor(teacherId: number | null | undefined): teacherId is number {
  return typeof teacherId === 'number' && Number.isSafeInteger(teacherId) && teacherId > 0;
}

/**
 * Persistable teacher foreign key.
 *
 * Same rule as `hasPersistedTeacherActor`, but for the nullable columns (audit log
 * `actor_id`, conference `confirmed_by`/`changed_by`) where "no actor" is a legitimate
 * state. A missing, non-integer or non-positive id collapses to `null` instead of
 * persisting a sentinel that points at a phantom teacher row.
 */
export function safeTeacherId(teacherId: number | null | undefined): number | null {
  return hasPersistedTeacherActor(teacherId) ? teacherId : null;
}

/**
 * Strict positive integer parser for numbers or strings.
 * Rejects non-integers, numbers <= 0, and strings with non-digit characters.
 */
export function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 && value <= MAX_POSTGRES_INTEGER ? value : null;
  }
  if (typeof value === 'string') {
    return parseIdParam(value);
  }
  return null;
}
