import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  behaviorCards,
  finalRanks,
  pupils,
  schoolClasses,
  teachingAssignments,
  timeoutIncidents,
} from '../db/schema.js';
import { config } from '../config.js';
import {
  forbid,
  getClassAccessMap,
  getGlobalAccess,
  requireAuth,
  type ClassAccess,
} from '../lib/guards.js';
import { computePupilBehaviorStage } from '../lib/behavior-stages.js';
import { currentTimeOutCutoff } from '../lib/timeout-activity.js';
import { effectiveCardDemotionStepsFromCounts } from '../lib/rank-demotion.js';
import { demoteBy, isRank } from '../lib/ranking.js';
import { getLatestRound } from '../lib/rounds.js';

/**
 * Format a JS Date as a local wall-clock timestamp string for PostgreSQL `timestamp`
 * (without time zone) comparisons. Drizzle serializes a `Date` via `toISOString()`,
 * and PostgreSQL drops the offset when casting to `timestamp`, which would shift
 * comparisons by the server's UTC offset.
 */
function formatLocalTimestamp(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  );
}

function toLocalSqlTimestamp(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? formatLocalTimestamp(date) : null;
}

/**
 * The "Alle Klassen" classroom-behaviour overview.
 *
 * This is the read model behind the school-wide behaviour view: one row per active
 * pupil with the status a teacher needs before deciding on a card, Time-Out or
 * Cool-Down (confirmed rank, behaviour stage, active cards/time-outs) plus whether
 * the caller may act in that pupil's class.
 *
 * It is deliberately not a general pupil directory: no comments, no evaluations,
 * no ratings and no per-teacher notes. Those stay behind the class-scoped routes.
 */

interface StatusPupil {
  id: number;
  fullName: string;
  classId: number;
  className: string;
  grade: number;
  rank: 'Lehrling' | 'Geselle' | 'Meister' | null;
  stage: {
    level: number;
    title: string;
    type: 'green' | 'neutral' | 'red';
    behaviorGrade: string;
  } | null;
  counts: {
    green: number;
    yellow: number;
    red: number;
    timeout: number;
    cooldown: number;
  };
  /** The running Time-Out / Cool-Down for this pupil, if there is one. */
  activeIncident: {
    id: string;
    kind: 'timeout' | 'cooldown';
    sentAt: Date;
    taskAssignment: string;
  } | null;
  /** True when the caller may record behaviour for this pupil (own class or school-wide). */
  canRecord: boolean;
}

export const behaviorRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/behavior/overview — every class, every active pupil, behaviour status.
   *
   * Staff only. When BEHAVIOUR_SCHOOL_WIDE is disabled the list is scoped to the
   * caller's own classes (or all classes for school leadership, exactly like the
   * statistics scope), so a misconfigured deployment does not silently publish the
   * school roster.
   */
  fastify.get('/overview', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);

    if (user.role === 'pupil') {
      return forbid(reply, 'Die Klassenübersicht ist für Lehrkräfte freigegeben.');
    }

    const schoolWide = config.behaviourSchoolWide;
    // A read-only "Ansehen als" session may look, but not act.
    const canActSchoolWide = schoolWide && user.viewAs !== true;

    // Wave 1: load school classes, latest observation round, and restricted access scope
    // concurrently. `.then((rows) => rows)` materializes a single Promise from the Drizzle
    // thenable so `school_classes` and `teaching_assignments` execute at most once per request.
    const schoolClassesPromise = db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        grade: schoolClasses.grade,
        headTeacher1: schoolClasses.headTeacher1,
        headTeacher2: schoolClasses.headTeacher2,
      })
      .from(schoolClasses)
      .where(and(ne(schoolClasses.name, 'LW'), gt(schoolClasses.grade, 0)))
      .orderBy(schoolClasses.grade, schoolClasses.name)
      .then((rows) => rows);

    const teachingAssignmentsPromise =
      !schoolWide && user.role !== 'admin' && user.teacherId
        ? db
            .select({
              classId: teachingAssignments.classId,
              subjectName: teachingAssignments.subjectName,
              subjectCode: teachingAssignments.subjectCode,
            })
            .from(teachingAssignments)
            .where(eq(teachingAssignments.teacherId, user.teacherId))
            .then((rows) => rows)
        : undefined;

    const [rawClasses, round, global] = await Promise.all([
      schoolClassesPromise,
      getLatestRound(),
      schoolWide
        ? Promise.resolve(null)
        : getGlobalAccess(user, {
            schoolClassesPromise,
            teachingAssignmentsPromise,
          }),
    ]);

    const allClasses = rawClasses.map(({ id, name, grade }) => ({ id, name, grade }));
    let visibleClasses = allClasses;
    /** Per-class access for the non-school-wide mode; resolved from preloaded Wave 1 rows. */
    let accessByClass: Map<number, ClassAccess> | null = null;

    if (!schoolWide && global) {
      visibleClasses =
        global.classIds === null
          ? allClasses
          : allClasses.filter((cls) => global.classIds!.includes(cls.id));
      if (visibleClasses.length > 0) {
        accessByClass = await getClassAccessMap(
          user,
          visibleClasses.map((cls) => cls.id),
          {
            schoolClasses: rawClasses,
            teachingAssignments: teachingAssignmentsPromise,
          },
        );
      }
    }

    if (visibleClasses.length === 0) {
      return reply.send({ schoolWide, classes: [], pupils: [] });
    }

    const classIds = visibleClasses.map((cls) => cls.id);
    // One `now` for the whole roster keeps two pupils from disagreeing mid-request.
    const now = new Date();
    const nowSql = formatLocalTimestamp(now);
    const cutoffSql = formatLocalTimestamp(currentTimeOutCutoff(now));

    const roundStartSql = toLocalSqlTimestamp(round?.startsOn);
    const roundEndSql = toLocalSqlTimestamp(round?.endsOn);
    const inRoundConditions = [];
    if (roundStartSql !== null) {
      inRoundConditions.push(sql`${behaviorCards.createdAt} >= ${roundStartSql}::timestamp`);
    }
    if (roundEndSql !== null) {
      inRoundConditions.push(sql`${behaviorCards.createdAt} <= ${roundEndSql}::timestamp`);
    }
    const inRoundSql = inRoundConditions.length > 0 ? and(...inRoundConditions)! : sql`true`;

    // Wave 2: execute all pupil-level reads concurrently and aggregate cards/incidents in SQL.
    const [classPupils, confirmedRanks, cardSummaries, incidentCounts, activeIncidents] =
      await Promise.all([
        db
          .select({
            id: pupils.id,
            fullName: pupils.fullName,
            classId: pupils.classId,
            className: schoolClasses.name,
            grade: schoolClasses.grade,
          })
          .from(pupils)
          .innerJoin(schoolClasses, eq(schoolClasses.id, pupils.classId))
          .where(and(inArray(pupils.classId, classIds), eq(pupils.isArchived, false)))
          .orderBy(schoolClasses.grade, schoolClasses.name, pupils.fullName),
        round === null
          ? Promise.resolve([])
          : db
              .select({
                pupilId: finalRanks.pupilId,
                rank: finalRanks.rank,
                confirmedAt: finalRanks.confirmedAt,
              })
              .from(finalRanks)
              .innerJoin(pupils, eq(pupils.id, finalRanks.pupilId))
              .where(
                and(
                  inArray(pupils.classId, classIds),
                  eq(pupils.isArchived, false),
                  eq(finalRanks.roundId, round.id),
                ),
              ),
        round === null
          ? db
              .select({
                pupilId: behaviorCards.pupilId,
                green: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'green')::int`,
                yellow: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'yellow')::int`,
                red: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'red')::int`,
                redAfterConfirm: sql<number>`0::int`,
                yellowInRound: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'yellow' and ${inRoundSql})::int`,
                yellowInRoundAtConfirm: sql<number>`0::int`,
              })
              .from(behaviorCards)
              .innerJoin(pupils, eq(pupils.id, behaviorCards.pupilId))
              .where(
                and(
                  inArray(pupils.classId, classIds),
                  eq(pupils.isArchived, false),
                  isNull(behaviorCards.revokedAt),
                ),
              )
              .groupBy(behaviorCards.pupilId)
          : db
              .select({
                pupilId: behaviorCards.pupilId,
                green: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'green')::int`,
                yellow: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'yellow')::int`,
                red: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'red')::int`,
                redAfterConfirm: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'red' and ${finalRanks.confirmedAt} is not null and ${behaviorCards.createdAt} > ${finalRanks.confirmedAt})::int`,
                yellowInRound: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'yellow' and ${inRoundSql})::int`,
                yellowInRoundAtConfirm: sql<number>`count(*) filter (where ${behaviorCards.cardType} = 'yellow' and ${inRoundSql} and ${finalRanks.confirmedAt} is not null and ${behaviorCards.createdAt} <= ${finalRanks.confirmedAt})::int`,
              })
              .from(behaviorCards)
              .innerJoin(pupils, eq(pupils.id, behaviorCards.pupilId))
              .leftJoin(
                finalRanks,
                and(eq(finalRanks.pupilId, behaviorCards.pupilId), eq(finalRanks.roundId, round.id)),
              )
              .where(
                and(
                  inArray(pupils.classId, classIds),
                  eq(pupils.isArchived, false),
                  isNull(behaviorCards.revokedAt),
                ),
              )
              .groupBy(behaviorCards.pupilId),
        db
          .select({
            pupilId: timeoutIncidents.pupilId,
            timeout: sql<number>`count(*) filter (where ${timeoutIncidents.kind} = 'timeout' or ${timeoutIncidents.kind} is null)::int`,
            cooldown: sql<number>`count(*) filter (where ${timeoutIncidents.kind} = 'cooldown')::int`,
          })
          .from(timeoutIncidents)
          .innerJoin(pupils, eq(pupils.id, timeoutIncidents.pupilId))
          .where(and(inArray(pupils.classId, classIds), eq(pupils.isArchived, false)))
          .groupBy(timeoutIncidents.pupilId),
        // Ignore already-expired rows before the background sweeper closes them, and pick
        // the newest *current* incident deterministically per pupil. `expires_at IS NULL`
        // is bounded to its own local calendar day via `cutoffSql`, matching `isCurrentTimeOut`.
        db
          .selectDistinctOn([timeoutIncidents.pupilId], {
            id: timeoutIncidents.id,
            pupilId: timeoutIncidents.pupilId,
            kind: timeoutIncidents.kind,
            sentAt: timeoutIncidents.sentAt,
            taskAssignment: timeoutIncidents.taskAssignment,
          })
          .from(timeoutIncidents)
          .innerJoin(pupils, eq(pupils.id, timeoutIncidents.pupilId))
          .where(
            and(
              inArray(pupils.classId, classIds),
              eq(pupils.isArchived, false),
              eq(timeoutIncidents.status, 'active'),
              sql`(${timeoutIncidents.expiresAt} > ${nowSql}::timestamp or (${timeoutIncidents.expiresAt} is null and ${timeoutIncidents.sentAt} >= ${cutoffSql}::timestamp))`,
            ),
          )
          .orderBy(timeoutIncidents.pupilId, desc(timeoutIncidents.sentAt), desc(timeoutIncidents.id)),
      ]);

    if (classPupils.length === 0) {
      return reply.send({ schoolWide, classes: visibleClasses, pupils: [] });
    }

    const rankByPupil = new Map(confirmedRanks.map((row) => [row.pupilId, row]));
    const cardSummaryByPupil = new Map(cardSummaries.map((row) => [row.pupilId, row]));
    const incidentCountByPupil = new Map(incidentCounts.map((row) => [row.pupilId, row]));
    const activeIncidentByPupil = new Map(activeIncidents.map((row) => [row.pupilId, row]));

    const rows: StatusPupil[] = classPupils.map((pupil) => {
      const cardSummary = cardSummaryByPupil.get(pupil.id);
      const incidentSummary = incidentCountByPupil.get(pupil.id);
      const green = Number(cardSummary?.green ?? 0);
      const yellow = Number(cardSummary?.yellow ?? 0);
      const red = Number(cardSummary?.red ?? 0);
      const timeout = Number(incidentSummary?.timeout ?? 0);
      const cooldown = Number(incidentSummary?.cooldown ?? 0);

      const activeIncident = activeIncidentByPupil.get(pupil.id) ?? null;

      const stageResult = computePupilBehaviorStage(green, yellow, red, timeout);
      const confirmed = rankByPupil.get(pupil.id);
      let rank: StatusPupil['rank'] = null;
      if (isRank(confirmed?.rank)) {
        const hasConfirmedAt =
          confirmed.confirmedAt != null &&
          Number.isFinite(new Date(confirmed.confirmedAt).getTime());
        const demotionSteps = effectiveCardDemotionStepsFromCounts(
          {
            redCount: red,
            redAfterConfirmCount: Number(cardSummary?.redAfterConfirm ?? 0),
            yellowInRoundCount: Number(cardSummary?.yellowInRound ?? 0),
            yellowInRoundAtConfirmCount: Number(cardSummary?.yellowInRoundAtConfirm ?? 0),
          },
          hasConfirmedAt,
        );
        rank = demoteBy(confirmed.rank, demotionSteps);
      }
      const canRecord = schoolWide
        ? canActSchoolWide
        : accessByClass?.get(pupil.classId)?.canRecord === true && user.viewAs !== true;

      return {
        id: pupil.id,
        fullName: pupil.fullName,
        classId: pupil.classId,
        className: pupil.className,
        grade: pupil.grade,
        rank,
        stage: {
          level: stageResult.currentStage,
          title: stageResult.stageInfo.title,
          type: stageResult.stageInfo.type,
          behaviorGrade: stageResult.behaviorGrade,
        },
        counts: { green, yellow, red, timeout, cooldown },
        activeIncident: activeIncident
          ? {
              id: activeIncident.id,
              kind: activeIncident.kind === 'cooldown' ? 'cooldown' : 'timeout',
              sentAt: activeIncident.sentAt,
              taskAssignment: activeIncident.taskAssignment,
            }
          : null,
        canRecord,
      };
    });

    return reply.send({ schoolWide, classes: visibleClasses, pupils: rows });
  });
};
