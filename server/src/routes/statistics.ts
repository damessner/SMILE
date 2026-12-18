import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  assessmentRubrics,
  behaviorCards,
  behaviorTags,
  evaluationItems,
  evaluations,
  finalRanks,
  observationRounds,
  pupilBehaviorActions,
  pupils,
  rubricCriteria,
  schoolClasses,
  teachers,
  teachingAssignments,
  timeoutIncidents,
  webuntisSyncOutbox,
} from '../db/schema.js';
import {
  forbid,
  getGlobalAccess,
  parseIdParam,
  requireAuth,
  type AuthUser,
} from '../lib/guards.js';
import { config } from '../config.js';
import { tallyBehaviorCounts } from '../lib/behavior-counts.js';

import { computePupilBehaviorStage } from '../lib/behavior-stages.js';
import {
  buildSubjectStatistics,
  calculateSubjectDistribution,
  type PupilStatisticsSummary,
} from '../lib/subject-statistics.js';
import { PERIOD_TIMES } from '../lib/period-times.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

interface ParsedDateRange {
  startDate: string | null;
  endDate: string | null;
  startBound: Date | null;
  endBound: Date | null;
  /** Local wall-clock bound for SQL comparisons; see {@link parseLocalDateBound}. */
  startSql: string | null;
  endSql: string | null;
}

/**
 * Strictly parses a YYYY-MM-DD calendar date into local school-day start or end bounds,
 * matching the calendar validation pattern in webuntis/client.ts (`parseDateOnly`).
 *
 * Two representations are returned on purpose. `date` is the local instant used for the
 * in-process filtering of already loaded rows, where node-postgres has likewise decoded
 * the `timestamp` (without time zone) columns as local wall clock. `sql` is the same
 * boundary as a bare local timestamp string, because Drizzle serializes a `Date` with
 * `toISOString()` and PostgreSQL then *drops* the offset when casting to `timestamp`:
 * passing the `Date` would shift the whole window by the server's UTC offset (one hour in
 * Europe/Vienna), silently dropping the last hour of the end day and pulling in two extra
 * hours of the day before the start.
 *
 * Exported for the unit test that pins the wall-clock form; the route is the only caller.
 */
export function parseLocalDateBound(
  raw: string,
  bound: 'start' | 'end',
): { iso: string; date: Date; sql: string } | null {
  const trimmed = raw.trim();
  const match = ISO_DATE_ONLY.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = bound === 'start' ? '00:00:00.000' : '23:59:59.999';
  const date =
    bound === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return {
    iso: trimmed,
    date,
    sql: `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)} ${time}`,
  };
}

function parseDateRangeQuery(
  rawStart?: string,
  rawEnd?: string,
): { ok: true; range: ParsedDateRange } | { ok: false; error: string } {
  const startTrimmed = typeof rawStart === 'string' ? rawStart.trim() : '';
  const endTrimmed = typeof rawEnd === 'string' ? rawEnd.trim() : '';

  let startDate: string | null = null;
  let startBound: Date | null = null;
  let startSql: string | null = null;
  if (startTrimmed !== '') {
    const parsed = parseLocalDateBound(startTrimmed, 'start');
    if (!parsed) {
      return { ok: false, error: 'Ungültiges Startdatum. Erwartet wird das Format JJJJ-MM-TT.' };
    }
    startDate = parsed.iso;
    startBound = parsed.date;
    startSql = parsed.sql;
  }

  let endDate: string | null = null;
  let endBound: Date | null = null;
  let endSql: string | null = null;
  if (endTrimmed !== '') {
    const parsed = parseLocalDateBound(endTrimmed, 'end');
    if (!parsed) {
      return { ok: false, error: 'Ungültiges Enddatum. Erwartet wird das Format JJJJ-MM-TT.' };
    }
    endDate = parsed.iso;
    endBound = parsed.date;
    endSql = parsed.sql;
  }

  if (startBound && endBound && startBound.getTime() > endBound.getTime()) {
    return { ok: false, error: 'Das Startdatum darf nicht nach dem Enddatum liegen.' };
  }

  return { ok: true, range: { startDate, endDate, startBound, endBound, startSql, endSql } };
}

function isWithinDateBounds(ts: Date | string, startBound: Date | null, endBound: Date | null): boolean {
  const time = new Date(ts).getTime();
  if (startBound && time < startBound.getTime()) return false;
  if (endBound && time > endBound.getTime()) return false;
  return true;
}

function groupBy<T, K>(items: readonly T[], keyFn: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
}

function formatLocalTimestampSql(date: Date): string {
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)} ${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(date.getSeconds(), 2)}.${pad(date.getMilliseconds(), 3)}`;
}

/**
 * 14-day trend: negative incident count (yellow, red, time-out) in the last 14 days
 * vs. the 14 days before that. `delta > 0` means more negative incidents accumulated recently.
 */
function computeTrend14d(timestamps: number[], now = Date.now()) {
  const curr = timestamps.filter((t) => t > now - 14 * DAY_MS && t <= now).length;
  const prev = timestamps.filter((t) => t > now - 28 * DAY_MS && t <= now - 14 * DAY_MS).length;
  return { prev, curr, delta: curr - prev };
}

export const statisticsRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/statistics/overview?classId=...&includeEvaluations=false
   *
   * Factual school & class statistics dashboard.
   * Focuses purely on objective facts:
   * 1. Behavioral cards & incident totals (Green, Yellow, Red, Time-Out, Cool-Down)
   * 2. Per-class distribution and breakdown
   * 3. Temporal incident breakdown (by weekday and lesson period)
   * 4. Per-pupil factual card statistics
   *
   * READ-ONLY. Pupil logins are excluded outright: this view is for staff.
   */
  fastify.get('/overview', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user: AuthUser = requireAuth(request);
    const {
      classId,
      startDate: rawStartDate,
      endDate: rawEndDate,
      includeEvaluations: rawIncludeEvaluations,
    } = request.query as {
      classId?: string;
      startDate?: string;
      endDate?: string;
      includeEvaluations?: string;
    };
    const includeEvaluations = rawIncludeEvaluations !== 'false' && rawIncludeEvaluations !== '0';

    if (user.role === 'pupil') {
      return forbid(reply, 'Die Schulstatistik ist für Lehrkräfte freigegeben.');
    }

    const parsedRange = parseDateRangeQuery(rawStartDate, rawEndDate);
    if (!parsedRange.ok) {
      return reply.status(400).send({ error: parsedRange.error });
    }
    const { startDate, endDate, startBound, endBound, startSql, endSql } = parsedRange.range;
    const dateRangeMeta =
      startDate !== null || endDate !== null ? { startDate, endDate } : null;
    const trendAnchorMs = endBound ? endBound.getTime() : Date.now();

    const schoolWide = config.statisticsSchoolWide;

    // Wave 1 (<= 4 concurrent queries): latest WebUntis sync, school classes,
    // latest observation round, and global access scope when restricted.
    // `.then((rows) => rows)` materializes a single Promise from the Drizzle
    // thenable so awaiting it in both Wave 1 and `getGlobalAccess` executes
    // `school_classes` exactly once.
    const schoolClassesPromise = db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        grade: schoolClasses.grade,
        headTeacher1: schoolClasses.headTeacher1,
        headTeacher2: schoolClasses.headTeacher2,
      })
      .from(schoolClasses)
      .orderBy(schoolClasses.grade, schoolClasses.name)
      .then((rows) => rows);

    const [doneSyncs, rawClasses, latestRounds, global] = await Promise.all([
      // Last successful WebUntis sync, shown as a badge on the dashboard.
      db
        .select({ updatedAt: webuntisSyncOutbox.updatedAt, status: webuntisSyncOutbox.status })
        .from(webuntisSyncOutbox)
        .where(eq(webuntisSyncOutbox.status, 'done'))
        .orderBy(desc(webuntisSyncOutbox.updatedAt))
        .limit(1),
      schoolClassesPromise,
      db
        .select()
        .from(observationRounds)
        .orderBy(desc(observationRounds.createdAt))
        .limit(1),
      schoolWide
        ? Promise.resolve({ classIds: null as number[] | null })
        : getGlobalAccess(user, { schoolClassesPromise }),
    ]);
    let lastUntisSyncAt: Date | null = null;
    for (const row of doneSyncs) {
      // Status and ordering are enforced in SQL; this keeps the result defensive under mocks too.
      if (row.status === 'done' && row.updatedAt && (!lastUntisSyncAt || row.updatedAt > lastUntisSyncAt)) {
        lastUntisSyncAt = row.updatedAt;
      }
    }
    const statsMeta = { lastUntisSyncAt, dateRange: dateRangeMeta };

    const buildScope = () => ({
      restricted: global.classIds !== null,
      schoolWide,
      classIds: global.classIds,
    });

    if (global.classIds !== null && global.classIds.length === 0) {
      return reply.send({
        classes: [],
        round: null,
        rubricConfig: currentRubricConfig(),
        distribution: emptyDistribution(),
        pupils: [],
        pupilCardStats: [],
        cardsSummary: emptyCardsSummary(),
        tagBreakdown: [],
        classBreakdown: [],
        gradeProgression: [],
        scope: buildScope(),
        meta: statsMeta,
      });
    }

    const allClasses = rawClasses.map(({ id, name, grade }) => ({ id, name, grade }));

    const visibleClasses =
      global.classIds === null
        ? allClasses
        : allClasses.filter((c) => global.classIds!.includes(c.id));

    const [round] = latestRounds;

    let targetClassIds: number[];
    if (classId && classId !== 'all') {
      const cid = parseIdParam(String(classId), 'classId');
      if (!cid) {
        return reply.status(400).send({ error: 'Ungültige Klassen-ID.' });
      }
      if (global.classIds !== null && !global.classIds.includes(cid)) {
        return reply.status(403).send({
          error: 'Für diese Klasse haben Sie keine Zugriffsberechtigung.',
        });
      }
      targetClassIds = [cid];
    } else {
      targetClassIds = visibleClasses.map((c) => c.id);
    }

    if (targetClassIds.length === 0) {
      return reply.send({
        classes: visibleClasses,
        round: round ?? null,
        rubricConfig: currentRubricConfig(),
        distribution: emptyDistribution(),
        pupils: [],
        pupilCardStats: [],
        cardsSummary: emptyCardsSummary(),
        tagBreakdown: [],
        classBreakdown: [],
        gradeProgression: [],
        scope: buildScope(),
        meta: statsMeta,
      });
    }

    // Wave 2 (4 or 6 concurrent queries): class-scoped reads plus teaching assignments and teachers when evaluations are requested.
    const shouldLoadEvaluations = Boolean(round && includeEvaluations);
    const trendWindowStartMs = trendAnchorMs - 28 * DAY_MS;
    // Expand the SQL lower bound to 28 days before trendAnchorMs when the selected date range
    // is shorter than 28 days so trend14d still compares against the preceding 14-day window.
    // KPI totals and breakdowns remain strictly bounded to [startBound, endBound] in JS below.
    const queryStartSql =
      startBound && startBound.getTime() > trendWindowStartMs
        ? formatLocalTimestampSql(new Date(trendWindowStartMs))
        : startSql;

    const cardPredicates = [
      inArray(behaviorCards.classId, targetClassIds),
      isNull(behaviorCards.revokedAt),
    ];
    // Compare against the local wall-clock string, never the `Date`: Drizzle serializes a
    // Date with `toISOString()` and PostgreSQL drops the offset when casting to `timestamp`,
    // which would shift the window by the server's UTC offset. See `parseLocalDateBound`.
    if (queryStartSql) cardPredicates.push(sql`${behaviorCards.createdAt} >= ${queryStartSql}`);
    if (endSql) cardPredicates.push(sql`${behaviorCards.createdAt} <= ${endSql}`);

    const timeoutPredicates = [inArray(timeoutIncidents.classId, targetClassIds)];
    if (queryStartSql) timeoutPredicates.push(sql`${timeoutIncidents.sentAt} >= ${queryStartSql}`);
    if (endSql) timeoutPredicates.push(sql`${timeoutIncidents.sentAt} <= ${endSql}`);

    const [classPupils, rawActiveCards, rawClassTimeouts, classAssignments, allTeachers, allBehaviorTags] = await Promise.all([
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
        .where(and(inArray(pupils.classId, targetClassIds), eq(pupils.isArchived, false)))
        .orderBy(schoolClasses.grade, schoolClasses.name, pupils.fullName),
      // Fetch active behavioral cards and timeouts (filtered by inclusive local school-day bounds when present)
      db
        .select({
          id: behaviorCards.id,
          pupilId: behaviorCards.pupilId,
          classId: behaviorCards.classId,
          cardType: behaviorCards.cardType,
          tagId: behaviorCards.tagId,
          createdAt: behaviorCards.createdAt,
          note: behaviorCards.note,
        })
        .from(behaviorCards)
        .where(and(...cardPredicates)),
      db
        .select({
          id: timeoutIncidents.id,
          pupilId: timeoutIncidents.pupilId,
          classId: timeoutIncidents.classId,
          kind: timeoutIncidents.kind,
          tagId: timeoutIncidents.tagId,
          sentAt: timeoutIncidents.sentAt,
          recordedAt: timeoutIncidents.recordedAt,
          status: timeoutIncidents.status,
        })
        .from(timeoutIncidents)
        .where(and(...timeoutPredicates)),
      shouldLoadEvaluations
        ? db
            .select({
              classId: teachingAssignments.classId,
              subjectCode: teachingAssignments.subjectCode,
              subjectName: teachingAssignments.subjectName,
            })
            .from(teachingAssignments)
            .where(inArray(teachingAssignments.classId, targetClassIds))
        : Promise.resolve([]),
      shouldLoadEvaluations ? db.select().from(teachers) : Promise.resolve([]),
      db
        .select({
          id: behaviorTags.id,
          targetType: behaviorTags.targetType,
          label: behaviorTags.label,
          isActive: behaviorTags.isActive,
          sortOrder: behaviorTags.sortOrder,
        })
        .from(behaviorTags),
    ]);

    const targetClassSet = new Set(targetClassIds);
    // Date and class bounds are filtered in SQL; the JS guard keeps mocked unit tests consistent too.
    const activeCards = rawActiveCards.filter(
      (c) =>
        targetClassSet.has(c.classId) &&
        isWithinDateBounds(c.createdAt, startBound, endBound),
    );
    const classTimeouts = rawClassTimeouts.filter(
      (t) =>
        targetClassSet.has(t.classId) &&
        isWithinDateBounds(t.sentAt, startBound, endBound),
    );

    const pupilIds = classPupils.map((p) => p.id);

    type ItemRow = {
      id: string;
      evaluationId: string;
      criterionId: string;
      itemKey: string;
      rating: string;
      version: number;
      updatedByTeacherId: number | null;
      updatedAt: Date;
    };

    // Wave 3 (2 or 5 concurrent queries, only when pupilIds is non-empty):
    // latest behavior action per pupil, date-filtered tagged actions for tagBreakdown,
    // confirmed ranks, evaluations, and evaluation items.
    const periodActionPredicates = [
      inArray(pupilBehaviorActions.pupilId, pupilIds),
      isNotNull(pupilBehaviorActions.tagId),
    ];
    if (startSql) periodActionPredicates.push(sql`${pupilBehaviorActions.actionDate} >= ${startSql}`);
    if (endSql) periodActionPredicates.push(sql`${pupilBehaviorActions.actionDate} <= ${endSql}`);

    const [behaviorActions, rawPeriodTaggedActions, confirmedRanks, allEvals, allItems] = pupilIds.length > 0
      ? await Promise.all([
          // Latest behavior action (pädagogische Maßnahme) per pupil.
          db
            .selectDistinctOn([pupilBehaviorActions.pupilId], {
              pupilId: pupilBehaviorActions.pupilId,
              stageLevel: pupilBehaviorActions.stageLevel,
              stageTitle: pupilBehaviorActions.stageTitle,
              status: pupilBehaviorActions.status,
              actionDate: pupilBehaviorActions.actionDate,
              tagId: pupilBehaviorActions.tagId,
              notes: pupilBehaviorActions.notes,
              createdAt: pupilBehaviorActions.createdAt,
            })
            .from(pupilBehaviorActions)
            .where(inArray(pupilBehaviorActions.pupilId, pupilIds))
            .orderBy(
              pupilBehaviorActions.pupilId,
              desc(pupilBehaviorActions.actionDate),
              desc(pupilBehaviorActions.createdAt),
            ),
          // All tagged behavior actions within the active date range for TagBreakdownPanel.
          db
            .select({
              pupilId: pupilBehaviorActions.pupilId,
              tagId: pupilBehaviorActions.tagId,
              actionDate: pupilBehaviorActions.actionDate,
            })
            .from(pupilBehaviorActions)
            .where(and(...periodActionPredicates)),
          // Fetch confirmed ranks from finalRanks (synced with actual conference decisions)
          round
            ? db
                .select()
                .from(finalRanks)
                .where(and(inArray(finalRanks.pupilId, pupilIds), eq(finalRanks.roundId, round.id)))
            : Promise.resolve([]),
          shouldLoadEvaluations
            ? db
                .select()
                .from(evaluations)
                .where(and(inArray(evaluations.pupilId, pupilIds), eq(evaluations.roundId, round.id)))
            : Promise.resolve([]),
          shouldLoadEvaluations
            ? db
                .select({
                  id: evaluationItems.id,
                  evaluationId: evaluationItems.evaluationId,
                  criterionId: evaluationItems.criterionId,
                  itemKey: evaluationItems.itemKey,
                  rating: evaluationItems.rating,
                  version: evaluationItems.version,
                  updatedByTeacherId: evaluationItems.updatedByTeacherId,
                  updatedAt: evaluationItems.updatedAt,
                })
                .from(evaluationItems)
                .innerJoin(evaluations, eq(evaluationItems.evaluationId, evaluations.id))
                .where(and(inArray(evaluations.pupilId, pupilIds), eq(evaluations.roundId, round.id)))
            : Promise.resolve([] as ItemRow[]),
        ])
      : [[], [], [], [], [] as ItemRow[]];

    const pupilIdSet = new Set(pupilIds);
    const periodTaggedActions = rawPeriodTaggedActions.filter(
      (a) =>
        pupilIdSet.has(a.pupilId) &&
        Boolean(a.tagId) &&
        isWithinDateBounds(a.actionDate, startBound, endBound),
    );

    const tagById = new Map(allBehaviorTags.map((t) => [t.id, t]));

    const lastActionByPupil = new Map<number, (typeof behaviorActions)[number]>();
    for (const action of behaviorActions) {
      const prev = lastActionByPupil.get(action.pupilId);
      const actionTime = new Date(action.actionDate).getTime();
      const prevTime = prev ? new Date(prev.actionDate).getTime() : Number.NEGATIVE_INFINITY;
      const createdTime = new Date(action.createdAt).getTime();
      const prevCreated = prev ? new Date(prev.createdAt).getTime() : Number.NEGATIVE_INFINITY;
      if (!prev || actionTime > prevTime || (actionTime === prevTime && createdTime > prevCreated)) {
        lastActionByPupil.set(action.pupilId, action);
      }
    }

    // Pre-group active cards and timeouts by pupilId for O(1) lookup
    const cardsByPupil = groupBy(activeCards, (c) => c.pupilId);
    const timeoutsByPupil = groupBy(classTimeouts, (t) => t.pupilId);

    // Pre-group 28-day negative incidents (yellow, red, timeout only — excluding green and cooldown)
    // from rawActiveCards / rawClassTimeouts so short date ranges still have a full prior 14-day window.
    const trendCardsByPupil = groupBy(
      rawActiveCards.filter(
        (c) =>
          targetClassSet.has(c.classId) &&
          (c.cardType === 'yellow' || c.cardType === 'red'),
      ),
      (c) => c.pupilId,
    );
    const trendTimeoutsByPupil = groupBy(
      rawClassTimeouts.filter(
        (t) =>
          targetClassSet.has(t.classId) &&
          (t.kind === 'timeout' || t.kind == null),
      ),
      (t) => t.pupilId,
    );

    // Calculate individual pupil factual card stats
    const pupilCardStats = classPupils.map((p) => {
      const cards = cardsByPupil.get(p.id) ?? [];
      const timeouts = timeoutsByPupil.get(p.id) ?? [];
      const { green, yellow, red, cooldown, timeout } = tallyBehaviorCounts(cards, timeouts);
      const total = green + yellow + red + cooldown + timeout;

      // 14-day trend over negative incidents only (yellow cards, red cards, time-outs).
      // Excludes green cards and Cool-Down rows (both behavior_cards and timeout_incidents).
      const trendCards = trendCardsByPupil.get(p.id) ?? [];
      const trendTimeouts = trendTimeoutsByPupil.get(p.id) ?? [];
      const incidentTimes = [
        ...trendCards.map((c) => new Date(c.createdAt).getTime()),
        ...trendTimeouts.map((t) => new Date(t.recordedAt ?? t.sentAt).getTime()),
      ];

      const lastAction = lastActionByPupil.get(p.id);

      // Behavior stage (Mahnstufe ladder) from the same counts — pure function.
      const stage = computePupilBehaviorStage(green, yellow, red, timeout);

      return {
        id: p.id,
        fullName: p.fullName,
        classId: p.classId,
        className: p.className,
        grade: p.grade,
        green,
        yellow,
        red,
        timeout,
        cooldown,
        total,
        stage: { level: stage.currentStage, title: stage.stageInfo.title, type: stage.stageInfo.type },
        trend14d: computeTrend14d(incidentTimes, trendAnchorMs),
        lastAction: lastAction
          ? {
              date: lastAction.actionDate,
              stageLevel: lastAction.stageLevel,
              stageTitle: lastAction.stageTitle,
              status: lastAction.status,
              tagLabel: lastAction.tagId ? (tagById.get(lastAction.tagId)?.label ?? null) : null,
              notes: lastAction.notes ?? null,
            }
          : null,
      };
    });

    const cardsSummary = computeCardsSummary(activeCards, classTimeouts);
    const tagBreakdown = computeTagBreakdown(activeCards, classTimeouts, periodTaggedActions, tagById);
    const classBreakdown = computeClassBreakdown(
      allClasses.filter((c) => targetClassIds.includes(c.id)),
      classPupils,
      activeCards,
      classTimeouts,
      confirmedRanks,
    );
    const gradeProgression = computeGradeProgression(classBreakdown);

    // If there is no round or no pupils, return basic overview
    if (!round || pupilIds.length === 0) {
      return reply.send({
        classes: visibleClasses,
        round: round ?? null,
        rubricConfig: currentRubricConfig(),
        distribution: emptyDistribution(),
        pupils: [],
        pupilCardStats,
        cardsSummary,
        tagBreakdown,
        classBreakdown,
        gradeProgression,
        scope: buildScope(),
        meta: statsMeta,
      });
    }

    if (!includeEvaluations) {
      const confirmedByPupilId = new Map(confirmedRanks.map((r) => [r.pupilId, r]));
      const lightweightPupils = classPupils.map((p) => {
        const confirmed = confirmedByPupilId.get(p.id);
        return {
          id: p.id,
          fullName: p.fullName,
          classId: p.classId,
          className: p.className,
          grade: p.grade,
          conferenceDecision: confirmed
            ? {
                rank: confirmed.rank,
                isConfirmed: true as const,
                overrideReason: confirmed.overrideReason ?? null,
              }
            : null,
          isConfirmed: Boolean(confirmed),
          overrideReason: confirmed?.overrideReason ?? null,
        };
      });

      return reply.send({
        classes: visibleClasses,
        round,
        rubricConfig: currentRubricConfig(),
        distribution: emptyDistribution(),
        pupils: lightweightPupils,
        pupilCardStats,
        cardsSummary,
        tagBreakdown,
        classBreakdown,
        gradeProgression,
        scope: buildScope(),
        meta: statsMeta,
      });
    }

    const teacherMap = new Map(allTeachers.map((t) => [t.id, t]));

    const itemsByEvalId = new Map<string, ItemRow[]>();
    for (const it of allItems) {
      const list = itemsByEvalId.get(it.evaluationId) ?? [];
      list.push(it);
      itemsByEvalId.set(it.evaluationId, list);
    }

    const assignmentsByClass = new Map<number, Array<{ subjectCode: string; subjectName: string }>>();
    for (const a of classAssignments) {
      const list = assignmentsByClass.get(a.classId) ?? [];
      list.push(a);
      assignmentsByClass.set(a.classId, list);
    }

    const pupilsSummary = buildSubjectStatistics(
      classPupils,
      assignmentsByClass,
      allEvals,
      itemsByEvalId,
      teacherMap,
      {
        showForeignComments: config.statisticsShowForeignComments,
        viewerRole: user.role,
        viewerTeacherId: user.teacherId,
        confirmedRanks: confirmedRanks.map((r) => ({
          pupilId: r.pupilId,
          rank: r.rank,
          overrideReason: r.overrideReason,
        })),
      },
    );

    const distribution = calculateSubjectDistribution(pupilsSummary);

    return reply.send({
      classes: visibleClasses,
      round,
      rubricConfig: currentRubricConfig(),
      distribution,
      pupils: pupilsSummary,
      pupilCardStats,
      cardsSummary,
      tagBreakdown,
      classBreakdown,
      gradeProgression,
      scope: buildScope(),
      meta: statsMeta,
    });
  });

  /**
   * GET /api/statistics/incidents
   *
   * Read-only incident drill-down endpoint for SchoolStatistics.
   * Reuses the same authentication, pupil denial, school-wide/class scoping,
   * local date-range bounds, and PERIOD_TIMES bucketing as /overview.
   */
  fastify.get('/incidents', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user: AuthUser = requireAuth(request);
    if (user.role === 'pupil') {
      return forbid(reply, 'Die Schulstatistik ist für Lehrkräfte freigegeben.');
    }

    const query = request.query as {
      classId?: string;
      startDate?: string;
      endDate?: string;
      cardType?: string;
      tagId?: string;
      weekday?: string;
      period?: string;
      q?: string;
      limit?: string;
      offset?: string;
    };

    const parsedRange = parseDateRangeQuery(query.startDate, query.endDate);
    if (!parsedRange.ok) {
      return reply.status(400).send({ error: parsedRange.error });
    }
    const { startBound, endBound, startSql, endSql } = parsedRange.range;

    // Validate optional weekday (1=Mo..5=Fr)
    let weekdayFilter: number | null = null;
    if (query.weekday !== undefined && query.weekday.trim() !== '') {
      const parsed = Number(query.weekday);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
        return reply.status(400).send({ error: 'Ungültiger Wochentag. Erwartet wird 1 bis 5.' });
      }
      weekdayFilter = parsed;
    }

    // Validate optional period (1..PERIOD_TIMES.length)
    let periodFilter: number | null = null;
    if (query.period !== undefined && query.period.trim() !== '') {
      const parsed = Number(query.period);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > PERIOD_TIMES.length) {
        return reply
          .status(400)
          .send({ error: `Ungültige Unterrichtsstunde. Erwartet wird 1 bis ${PERIOD_TIMES.length}.` });
      }
      periodFilter = parsed;
    }

    // Validate optional cardType (single or comma-separated)
    const VALID_TYPES = new Set(['green', 'yellow', 'red', 'timeout', 'cooldown', 'stage_action']);
    const DEFAULT_TYPES = ['green', 'yellow', 'red', 'timeout', 'cooldown'];
    const hasExplicitCardType = query.cardType !== undefined && query.cardType.trim() !== '';
    let allowedTypes: Set<string>;
    if (hasExplicitCardType) {
      const parts = query.cardType!
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length === 0 || parts.some((p) => !VALID_TYPES.has(p))) {
        return reply.status(400).send({ error: 'Ungültiger Kartentyp.' });
      }
      allowedTypes = new Set(parts);
    } else if ((weekdayFilter !== null || periodFilter !== null) && !query.tagId?.trim()) {
      // Match computeCardsSummary temporal charts (yellow + red + timeout)
      allowedTypes = new Set(['yellow', 'red', 'timeout']);
    } else {
      allowedTypes = new Set(DEFAULT_TYPES);
    }

    // Validate limit (default 50, max 200) and offset (default 0)
    let limit = 50;
    if (query.limit !== undefined && query.limit.trim() !== '') {
      const parsed = Number(query.limit);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return reply.status(400).send({ error: 'Ungültiges Limit.' });
      }
      limit = Math.min(200, parsed);
    }

    let offset = 0;
    if (query.offset !== undefined && query.offset.trim() !== '') {
      const parsed = Number(query.offset);
      if (!Number.isInteger(parsed) || parsed < 0) {
        return reply.status(400).send({ error: 'Ungültiger Offset.' });
      }
      offset = parsed;
    }

    const tagIdFilter = query.tagId?.trim() || null;
    const searchQ = query.q?.trim().toLowerCase() || null;

    const schoolWide = config.statisticsSchoolWide;
    const schoolClassesPromise = db
      .select({
        id: schoolClasses.id,
        name: schoolClasses.name,
        grade: schoolClasses.grade,
        headTeacher1: schoolClasses.headTeacher1,
        headTeacher2: schoolClasses.headTeacher2,
      })
      .from(schoolClasses)
      .orderBy(schoolClasses.grade, schoolClasses.name)
      .then((rows) => rows);

    const [rawClasses, global, allBehaviorTags] = await Promise.all([
      schoolClassesPromise,
      schoolWide
        ? Promise.resolve({ classIds: null as number[] | null })
        : getGlobalAccess(user, { schoolClassesPromise }),
      db
        .select({
          id: behaviorTags.id,
          label: behaviorTags.label,
          targetType: behaviorTags.targetType,
        })
        .from(behaviorTags),
    ]);

    const visibleClasses =
      global.classIds === null
        ? rawClasses
        : rawClasses.filter((c) => global.classIds!.includes(c.id));

    let targetClassIds: number[];
    if (query.classId && query.classId !== 'all') {
      const cid = parseIdParam(String(query.classId), 'classId');
      if (!cid) {
        return reply.status(400).send({ error: 'Ungültige Klassen-ID.' });
      }
      if (global.classIds !== null && !global.classIds.includes(cid)) {
        return reply.status(403).send({
          error: 'Für diese Klasse haben Sie keine Zugriffsberechtigung.',
        });
      }
      targetClassIds = [cid];
    } else {
      targetClassIds = visibleClasses.map((c) => c.id);
    }

    if (targetClassIds.length === 0) {
      return reply.send({ items: [], total: 0, limit, offset, hasMore: false });
    }

    const tagById = new Map(allBehaviorTags.map((t) => [t.id, t]));
    const tagMatchesStageAction = Boolean(
      tagIdFilter && tagById.get(tagIdFilter)?.targetType === 'stage_action',
    );
    if (tagMatchesStageAction && !hasExplicitCardType) {
      allowedTypes.add('stage_action');
    }

    const needCards =
      allowedTypes.has('green') || allowedTypes.has('yellow') || allowedTypes.has('red');
    const needTimeouts = allowedTypes.has('timeout') || allowedTypes.has('cooldown');
    const needActions = allowedTypes.has('stage_action');

    const cardPredicates = [
      inArray(behaviorCards.classId, targetClassIds),
      isNull(behaviorCards.revokedAt),
    ];
    if (startSql) cardPredicates.push(sql`${behaviorCards.createdAt} >= ${startSql}`);
    if (endSql) cardPredicates.push(sql`${behaviorCards.createdAt} <= ${endSql}`);
    if (tagIdFilter) cardPredicates.push(eq(behaviorCards.tagId, tagIdFilter));

    const timeoutPredicates = [inArray(timeoutIncidents.classId, targetClassIds)];
    if (startSql) timeoutPredicates.push(sql`${timeoutIncidents.sentAt} >= ${startSql}`);
    if (endSql) timeoutPredicates.push(sql`${timeoutIncidents.sentAt} <= ${endSql}`);
    if (tagIdFilter) timeoutPredicates.push(eq(timeoutIncidents.tagId, tagIdFilter));

    const actionPredicates = [
      inArray(pupils.classId, targetClassIds),
      eq(pupils.isArchived, false),
    ];
    if (startSql) actionPredicates.push(sql`${pupilBehaviorActions.actionDate} >= ${startSql}`);
    if (endSql) actionPredicates.push(sql`${pupilBehaviorActions.actionDate} <= ${endSql}`);
    if (tagIdFilter) actionPredicates.push(eq(pupilBehaviorActions.tagId, tagIdFilter));

    const [classPupils, rawCards, rawTimeouts, rawActions, allTeachers] = await Promise.all([
      db
        .select({
          id: pupils.id,
          fullName: pupils.fullName,
          classId: pupils.classId,
          className: schoolClasses.name,
        })
        .from(pupils)
        .innerJoin(schoolClasses, eq(schoolClasses.id, pupils.classId))
        .where(and(inArray(pupils.classId, targetClassIds), eq(pupils.isArchived, false))),
      needCards
        ? db
            .select({
              id: behaviorCards.id,
              pupilId: behaviorCards.pupilId,
              classId: behaviorCards.classId,
              teacherId: behaviorCards.teacherId,
              cardType: behaviorCards.cardType,
              tagId: behaviorCards.tagId,
              note: behaviorCards.note,
              createdAt: behaviorCards.createdAt,
              revokedAt: behaviorCards.revokedAt,
            })
            .from(behaviorCards)
            .where(and(...cardPredicates))
        : Promise.resolve([]),
      needTimeouts
        ? db
            .select({
              id: timeoutIncidents.id,
              pupilId: timeoutIncidents.pupilId,
              classId: timeoutIncidents.classId,
              sentByTeacherId: timeoutIncidents.sentByTeacherId,
              kind: timeoutIncidents.kind,
              tagId: timeoutIncidents.tagId,
              taskAssignment: timeoutIncidents.taskAssignment,
              sentAt: timeoutIncidents.sentAt,
              status: timeoutIncidents.status,
            })
            .from(timeoutIncidents)
            .where(and(...timeoutPredicates))
        : Promise.resolve([]),
      needActions
        ? db
            .select({
              id: pupilBehaviorActions.id,
              pupilId: pupilBehaviorActions.pupilId,
              teacherId: pupilBehaviorActions.teacherId,
              stageTitle: pupilBehaviorActions.stageTitle,
              status: pupilBehaviorActions.status,
              actionDate: pupilBehaviorActions.actionDate,
              tagId: pupilBehaviorActions.tagId,
              notes: pupilBehaviorActions.notes,
            })
            .from(pupilBehaviorActions)
            .innerJoin(pupils, eq(pupilBehaviorActions.pupilId, pupils.id))
            .where(and(...actionPredicates))
        : Promise.resolve([]),
      db
        .select({
          id: teachers.id,
          shortName: teachers.shortName,
        })
        .from(teachers),
    ]);

    const targetClassSet = new Set(targetClassIds);
    const classNameById = new Map(rawClasses.map((c) => [c.id, c.name]));
    const pupilById = new Map(classPupils.map((p) => [p.id, p]));
    const teacherShortById = new Map(allTeachers.map((t) => [t.id, t.shortName]));
    const tagLabelById = new Map(allBehaviorTags.map((t) => [t.id, t.label]));

    const resolveSlot = (ts: Date): { weekday: number | null; period: number | null } => {
      const day = ts.getDay();
      const weekday = day >= 1 && day <= 5 ? day : null;
      const min = ts.getHours() * 60 + ts.getMinutes();
      let period: number | null = null;
      for (const pt of PERIOD_TIMES) {
        if (min >= pt.startMin && min <= pt.endMin) {
          period = pt.period;
          break;
        }
      }
      return { weekday, period };
    };

    interface DrilldownIncident {
      id: string;
      source: 'card' | 'timeout' | 'action';
      type: 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown' | 'stage_action';
      pupilId: number;
      pupilName: string;
      classId: number;
      className: string;
      teacherShort: string | null;
      tagId: string | null;
      tagLabel: string | null;
      stageTitle?: string;
      note: string | null;
      timestamp: string;
      weekday: number | null;
      period: number | null;
      status?: string;
      _tsMs: number;
    }

    const combined: DrilldownIncident[] = [];

    for (const c of rawCards) {
      // Cooldowns are represented via timeout_incidents to avoid double counting.
      if (c.cardType === 'cooldown' || c.revokedAt) continue;
      if (!targetClassSet.has(c.classId)) continue;
      if (!allowedTypes.has(c.cardType)) continue;
      if (tagIdFilter && c.tagId !== tagIdFilter) continue;
      if (!isWithinDateBounds(c.createdAt, startBound, endBound)) continue;

      const ts = new Date(c.createdAt);
      const { weekday, period } = resolveSlot(ts);
      if (weekdayFilter !== null && weekday !== weekdayFilter) continue;
      if (periodFilter !== null && period !== periodFilter) continue;

      const pupil = pupilById.get(c.pupilId);
      const pupilName = pupil?.fullName ?? `Schüler #${c.pupilId}`;
      const className = pupil?.className ?? classNameById.get(c.classId) ?? String(c.classId);
      const teacherShort = c.teacherId ? (teacherShortById.get(c.teacherId) ?? null) : null;
      const tagLabel = c.tagId ? (tagLabelById.get(c.tagId) ?? null) : null;

      if (searchQ) {
        const haystack = [pupilName, className, c.note ?? '', tagLabel ?? '', teacherShort ?? '']
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchQ)) continue;
      }

      combined.push({
        id: c.id,
        source: 'card',
        type: c.cardType as 'green' | 'yellow' | 'red',
        pupilId: c.pupilId,
        pupilName,
        classId: c.classId,
        className,
        teacherShort,
        tagId: c.tagId ?? null,
        tagLabel,
        note: c.note ?? null,
        timestamp: ts.toISOString(),
        weekday,
        period,
        _tsMs: ts.getTime(),
      });
    }

    for (const t of rawTimeouts) {
      const incidentType = t.kind === 'cooldown' ? 'cooldown' : 'timeout';
      if (!targetClassSet.has(t.classId)) continue;
      if (!allowedTypes.has(incidentType)) continue;
      if (tagIdFilter && t.tagId !== tagIdFilter) continue;
      if (!isWithinDateBounds(t.sentAt, startBound, endBound)) continue;

      const ts = new Date(t.sentAt);
      const { weekday, period } = resolveSlot(ts);
      if (weekdayFilter !== null && weekday !== weekdayFilter) continue;
      if (periodFilter !== null && period !== periodFilter) continue;

      const pupil = pupilById.get(t.pupilId);
      const pupilName = pupil?.fullName ?? `Schüler #${t.pupilId}`;
      const className = pupil?.className ?? classNameById.get(t.classId) ?? String(t.classId);
      const teacherShort = t.sentByTeacherId ? (teacherShortById.get(t.sentByTeacherId) ?? null) : null;
      const tagLabel = t.tagId ? (tagLabelById.get(t.tagId) ?? null) : null;

      if (searchQ) {
        const haystack = [
          pupilName,
          className,
          t.taskAssignment ?? '',
          tagLabel ?? '',
          teacherShort ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchQ)) continue;
      }

      combined.push({
        id: t.id,
        source: 'timeout',
        type: incidentType,
        pupilId: t.pupilId,
        pupilName,
        classId: t.classId,
        className,
        teacherShort,
        tagId: t.tagId ?? null,
        tagLabel,
        note: t.taskAssignment ?? null,
        timestamp: ts.toISOString(),
        weekday,
        period,
        status: t.status,
        _tsMs: ts.getTime(),
      });
    }

    for (const a of rawActions) {
      if (!allowedTypes.has('stage_action')) continue;
      if (tagIdFilter && a.tagId !== tagIdFilter) continue;
      if (!isWithinDateBounds(a.actionDate, startBound, endBound)) continue;

      const pupil = pupilById.get(a.pupilId);
      if (!pupil || !targetClassSet.has(pupil.classId)) continue;

      const ts = new Date(a.actionDate);
      const { weekday, period } = resolveSlot(ts);
      if (weekdayFilter !== null && weekday !== weekdayFilter) continue;
      if (periodFilter !== null && period !== periodFilter) continue;

      const pupilName = pupil.fullName;
      const className = pupil.className ?? classNameById.get(pupil.classId) ?? String(pupil.classId);
      const teacherShort = a.teacherId ? (teacherShortById.get(a.teacherId) ?? null) : null;
      const tagLabel = a.tagId ? (tagLabelById.get(a.tagId) ?? null) : null;

      if (searchQ) {
        const haystack = [
          pupilName,
          className,
          a.stageTitle ?? '',
          a.notes ?? '',
          tagLabel ?? '',
          teacherShort ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchQ)) continue;
      }

      combined.push({
        id: a.id,
        source: 'action',
        type: 'stage_action',
        pupilId: a.pupilId,
        pupilName,
        classId: pupil.classId,
        className,
        teacherShort,
        tagId: a.tagId ?? null,
        tagLabel,
        stageTitle: a.stageTitle,
        status: a.status,
        note: a.notes ?? null,
        timestamp: ts.toISOString(),
        weekday,
        period,
        _tsMs: ts.getTime(),
      });
    }

    combined.sort((a, b) => b._tsMs - a._tsMs);
    const total = combined.length;
    const pageItems = combined.slice(offset, offset + limit).map(({ _tsMs: _, ...rest }) => rest);

    return reply.send({
      items: pageItems,
      total,
      limit,
      offset,
      hasMore: offset + pageItems.length < total,
    });
  });

  /** GET /api/statistics/rubric — the active rubric definition. */
  fastify.get('/rubric', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    requireAuth(request);
    const [rubric] = await db
      .select()
      .from(assessmentRubrics)
      .where(eq(assessmentRubrics.isDefault, true))
      .limit(1);
    if (!rubric) return reply.status(404).send({ error: 'Kein Bewertungsraster gefunden' });

    const criteria = await db
      .select()
      .from(rubricCriteria)
      .where(eq(rubricCriteria.rubricId, rubric.id))
      .orderBy(rubricCriteria.position);

    return reply.send({ rubric, criteria });
  });
};

function currentRubricConfig() {
  return {
    meister: config.rankThresholds.meister,
    geselle: config.rankThresholds.geselle,
    itemCount: config.rubricItemCount,
    aggregation: config.rankAggregation,
  };
}

function emptyDistribution() {
  return {
    lehrling: 0,
    geselle: 0,
    meister: 0,
    total: 0,
    percentLehrling: 0,
    percentGeselle: 0,
    percentMeister: 0,
  };
}

function emptyCardsSummary() {
  return {
    totals: {
      green: 0,
      yellow: 0,
      red: 0,
      cooldown: 0,
      timeout: 0,
      total: 0,
    },
    incidentsByDayOfWeek: [
      { day: 1, dayName: 'Mo', count: 0 },
      { day: 2, dayName: 'Di', count: 0 },
      { day: 3, dayName: 'Mi', count: 0 },
      { day: 4, dayName: 'Do', count: 0 },
      { day: 5, dayName: 'Fr', count: 0 },
    ],
    incidentsByPeriod: [
      { period: 1, label: '1. Stunde', time: '07:45 - 08:35', count: 0 },
      { period: 2, label: '2. Stunde', time: '08:40 - 09:30', count: 0 },
      { period: 3, label: '3. Stunde', time: '09:45 - 10:35', count: 0 },
      { period: 4, label: '4. Stunde', time: '10:40 - 11:30', count: 0 },
      { period: 5, label: '5. Stunde', time: '11:35 - 12:25', count: 0 },
      { period: 6, label: '6. Stunde', time: '12:30 - 13:20', count: 0 },
    ],
    incidentsByDayPeriod: [
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
    ],
  };
}

function computeCardsSummary(
  activeCards: Array<{
    id: string;
    pupilId: number;
    classId: number;
    cardType: string;
    createdAt: Date;
    note: string | null;
  }>,
  classTimeouts: Array<{
    id: string;
    pupilId: number;
    classId: number;
    kind: string;
    sentAt: Date;
    status: string;
  }>,
) {
  const { green, yellow, red, cooldown, timeout } = tallyBehaviorCounts(activeCards, classTimeouts);
  const total = green + yellow + red + cooldown + timeout;

  // Temporal analysis: Day of week & period
  const incidentDates: Date[] = [];
  for (const c of activeCards) {
    if (c.cardType === 'yellow' || c.cardType === 'red') {
      incidentDates.push(new Date(c.createdAt));
    }
  }
  for (const t of classTimeouts) {
    if (t.kind === 'timeout') {
      incidentDates.push(new Date(t.sentAt));
    }
  }

  const dayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];
  const dayCounts = [0, 0, 0, 0, 0];

  for (const ts of incidentDates) {
    const day = ts.getDay(); // 0=Sun, 1=Mon... 5=Fri
    if (day >= 1 && day <= 5) {
      dayCounts[day - 1]++;
    }
  }

  const incidentsByDayOfWeek = dayNames.map((name, i) => ({
    day: i + 1,
    dayName: name,
    count: dayCounts[i],
  }));

  const periodCounts = PERIOD_TIMES.slice(0, 6).map((pt) => ({
    period: pt.period,
    label: `${pt.period}. Stunde`,
    time: `${pt.start} - ${pt.end}`,
    count: 0,
  }));

  // Weekday × period matrix (5 rows Mo–Fr × 6 columns 1.–6. Stunde) for the
  // heatmap. Same incident timestamps as the two breakdowns above.
  const incidentsByDayPeriod: number[][] = dayNames.map(() => [0, 0, 0, 0, 0, 0]);

  for (const ts of incidentDates) {
    const min = ts.getHours() * 60 + ts.getMinutes();
    const day = ts.getDay(); // 0=Sun, 1=Mon... 5=Fri
    if (day < 1 || day > 5) continue;
    for (let i = 0; i < periodCounts.length; i++) {
      const pt = PERIOD_TIMES[i]!;
      if (min >= pt.startMin && min <= pt.endMin) {
        periodCounts[i].count++;
        incidentsByDayPeriod[day - 1][i]++;
        break;
      }
    }
  }

  return {
    totals: {
      green,
      yellow,
      red,
      cooldown,
      timeout,
      total,
    },
    incidentsByDayOfWeek,
    incidentsByPeriod: periodCounts,
    incidentsByDayPeriod,
  };
}

function computeClassBreakdown(
  classes: Array<{ id: number; name: string; grade: number }>,
  classPupils: Array<{ id: number; fullName: string; classId: number; className: string; grade: number }>,
  activeCards: Array<{ classId: number; cardType: string }>,
  classTimeouts: Array<{ classId: number; kind: string }>,
  confirmedRanks: Array<{ pupilId: number; rank: string }>,
) {
  const confirmedMap = new Map<number, string>();
  for (const cr of confirmedRanks) {
    confirmedMap.set(cr.pupilId, cr.rank);
  }

  const pupilsByClass = groupBy(classPupils, (p) => p.classId);
  const cardsByClass = groupBy(activeCards, (c) => c.classId);
  const timeoutsByClass = groupBy(classTimeouts, (t) => t.classId);

  return classes.map((sc) => {
    const classPupilsInThisClass = pupilsByClass.get(sc.id) ?? [];
    const cardsInClass = cardsByClass.get(sc.id) ?? [];
    const timeoutsInClass = timeoutsByClass.get(sc.id) ?? [];
    const { green, yellow, red, cooldown, timeout } = tallyBehaviorCounts(
      cardsInClass,
      timeoutsInClass,
    );
    const totalCards = green + yellow + red + cooldown + timeout;
    const totalIncidents = yellow + red + timeout;

    // Confirmed rank distribution synced with conference decisions
    let lehrling = 0;
    let geselle = 0;
    let meister = 0;
    let totalConfirmed = 0;

    for (const p of classPupilsInThisClass) {
      const rank = confirmedMap.get(p.id);
      if (rank === 'Meister') {
        meister++;
        totalConfirmed++;
      } else if (rank === 'Geselle') {
        geselle++;
        totalConfirmed++;
      } else if (rank === 'Lehrling') {
        lehrling++;
        totalConfirmed++;
      }
    }

    const pct = (n: number) => (totalConfirmed > 0 ? Math.round((n / totalConfirmed) * 100) : 0);

    return {
      classId: sc.id,
      className: sc.name,
      grade: sc.grade,
      pupilCount: classPupilsInThisClass.length,
      green,
      yellow,
      red,
      cooldown,
      timeout,
      totalCards,
      totalIncidents,
      lehrling,
      geselle,
      meister,
      totalConfirmed,
      percentLehrling: pct(lehrling),
      percentGeselle: pct(geselle),
      percentMeister: pct(meister),
    };
  });
}

function computeTagBreakdown(
  activeCards: Array<{ cardType: string; tagId?: string | null }>,
  classTimeouts: Array<{ kind: string; tagId?: string | null }>,
  behaviorActions: Array<{ tagId?: string | null }>,
  tagById: Map<string, { id: string; targetType: string; label: string; isActive: boolean; sortOrder: number }>,
) {
  const counts = new Map<string, number>();
  for (const card of activeCards) {
    // Cooldowns are also stored in timeout_incidents; count them once from classTimeouts.
    if (card.cardType === 'cooldown' || !card.tagId) continue;
    counts.set(card.tagId, (counts.get(card.tagId) ?? 0) + 1);
  }
  for (const incident of classTimeouts) {
    if (!incident.tagId) continue;
    counts.set(incident.tagId, (counts.get(incident.tagId) ?? 0) + 1);
  }
  for (const action of behaviorActions) {
    if (!action.tagId) continue;
    counts.set(action.tagId, (counts.get(action.tagId) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([tagId, count]) => {
      const tag = tagById.get(tagId);
      if (!tag) return null;
      return {
        tagId: tag.id,
        label: tag.label,
        targetType: tag.targetType,
        isActive: tag.isActive,
        count,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'de'));
}

function computeGradeProgression(classBreakdown: ReturnType<typeof computeClassBreakdown>) {
  const grades = [1, 2, 3, 4];
  return grades.map((grade) => {
    const classesInGrade = classBreakdown.filter((c) => c.grade === grade);
    let lehrling = 0;
    let geselle = 0;
    let meister = 0;
    let totalConfirmed = 0;
    let pupilCount = 0;

    for (const c of classesInGrade) {
      lehrling += c.lehrling;
      geselle += c.geselle;
      meister += c.meister;
      totalConfirmed += c.totalConfirmed;
      pupilCount += c.pupilCount;
    }

    const pct = (n: number) => (totalConfirmed > 0 ? Math.round((n / totalConfirmed) * 100) : 0);

    return {
      grade,
      gradeLabel: `${grade}. Schulstufe`,
      classCount: classesInGrade.length,
      pupilCount,
      lehrling,
      geselle,
      meister,
      totalConfirmed,
      percentLehrling: pct(lehrling),
      percentGeselle: pct(geselle),
      percentMeister: pct(meister),
    };
  });
}
