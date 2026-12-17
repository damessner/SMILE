import type { FastifyPluginAsync } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { teachingAssignments, timetableLessons } from '../db/schema.js';
import {
  badRequest,
  forbid,
  getTeacher,
  parseIdParam,
  requireAuth,
  isHeadmasterUser,
} from '../lib/guards.js';
import { parsePageParams } from '../lib/pagination.js';
// The bell schedule lives in lib/period-times.ts: the Lernwerkstatt duty lookup needs the
// same clock, and two copies of the timetable would eventually disagree about the period.
import { PERIOD_TIMES, currentPeriod } from '../lib/period-times.js';

function determinePeriodAndDay(customDay?: number, customPeriod?: number) {
  if (customDay && customPeriod) {
    const pInfo = PERIOD_TIMES.find((p) => p.period === customPeriod) || PERIOD_TIMES[0]!;
    return { dayOfWeek: customDay, period: customPeriod, periodInfo: pInfo, isSchoolHours: true };
  }

  return currentPeriod(new Date());
}

/** Weekday as `timetable_lessons.day_of_week` stores it (1=Mo … 5=Fr). */
const MIN_DAY_OF_WEEK = 1;
const MAX_DAY_OF_WEEK = 5;

export const timetableRoutes: FastifyPluginAsync = async (fastify) => {
  /** GET /api/timetable/current — the caller's own lesson right now. */
  fastify.get('/current', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    if (user.role === 'pupil') {
      return forbid(reply, 'Der Stundenplan ist für Lehrkräfte freigegeben.');
    }
    const query = request.query as { day?: string; period?: string };

    // Strict parsing. `Number.parseInt` accepted "1junk", let an overflow-sized day reach
    // an integer column (500), and reported `day=6` (Saturday) as `isSchoolHours: true`.
    let customDay: number | undefined;
    if (query.day !== undefined && query.day !== '') {
      const parsed = parseIdParam(query.day);
      if (parsed === null || parsed < MIN_DAY_OF_WEEK || parsed > MAX_DAY_OF_WEEK) {
        return badRequest(reply, 'Ungültiger Wochentag (1–5).');
      }
      customDay = parsed;
    }

    let customPeriod: number | undefined;
    if (query.period !== undefined && query.period !== '') {
      const parsed = parseIdParam(query.period);
      const maxPeriod = PERIOD_TIMES[PERIOD_TIMES.length - 1]!.period;
      if (parsed === null || parsed > maxPeriod) {
        return badRequest(reply, `Ungültige Stunde (1–${maxPeriod}).`);
      }
      customPeriod = parsed;
    }

    const { dayOfWeek, period, periodInfo, isSchoolHours } = determinePeriodAndDay(
      customDay,
      customPeriod,
    );

    if (!user.teacherId) {
      return reply.send({
        isTeacher: false,
        dayOfWeek,
        period,
        periodInfo,
        isSchoolHours,
        currentLesson: null,
        nextLesson: null,
        todayLessons: [],
        weekLessonsCount: 0,
      });
    }

    const todayLessons = await db
      .select()
      .from(timetableLessons)
      .where(
        and(
          eq(timetableLessons.teacherId, user.teacherId),
          eq(timetableLessons.dayOfWeek, dayOfWeek),
        ),
      )
      .orderBy(timetableLessons.period);

    const currentLesson = todayLessons.find((l) => l.period === period) ?? null;
    const nextLesson = todayLessons.find((l) => l.period > period) ?? null;

    const weekLessons = await db
      .select()
      .from(timetableLessons)
      .where(eq(timetableLessons.teacherId, user.teacherId))
      .orderBy(timetableLessons.dayOfWeek, timetableLessons.period);

    return reply.send({
      isTeacher: true,
      dayOfWeek,
      period,
      periodInfo,
      isSchoolHours,
      currentLesson,
      nextLesson,
      todayLessons,
      weekLessonsCount: weekLessons.length,
    });
  });

  /**
   * GET /api/timetable/teacher/:teacherId — another teacher's weekly schedule.
   *
   * Previously any authenticated user could read anyone's timetable, and
   * `parseInt` of a non-numeric value produced NaN which was passed straight into a
   * parameterised query. Now scoped to self, colleagues in shared classes, and
   * school leadership.
   */
  fastify.get(
    '/teacher/:teacherId',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
      const user = requireAuth(request);
      if (user.role === 'pupil') {
        return forbid(reply, 'Der Stundenplan ist für Lehrkräfte freigegeben.');
      }
      const { teacherId } = request.params as { teacherId: string };
      const tid = parseIdParam(teacherId, 'teacherId');
      if (!tid) return badRequest(reply, 'Ungültige Lehrpersonen-ID.');

      const parsed = parsePageParams(request.query);
      if (!parsed.ok) return reply.status(400).send({ error: parsed.error });

      const isSelf = user.teacherId === tid;
      const targetTeacher = await getTeacher(tid);
      if (!targetTeacher) return reply.status(404).send({ error: 'Lehrperson nicht gefunden' });

      if (!isSelf) {
        const allowed =
          user.role === 'admin' ||
          isHeadmasterUser(user, user.teacherId ? await getTeacher(user.teacherId) : null);

        if (!allowed) {
          // A regular teacher may only see a colleague's timetable if they share a class.
          if (!user.teacherId) {
            return reply.status(403).send({
              error: 'Sie dürfen den Stundenplan dieser Lehrperson nicht einsehen.',
            });
          }

          const mine = await db
            .select({ classId: teachingAssignments.classId })
            .from(teachingAssignments)
            .where(eq(teachingAssignments.teacherId, user.teacherId));
          const myClassIds = Array.from(new Set(mine.map((row) => row.classId)));
          if (myClassIds.length === 0) {
            return reply.status(403).send({
              error: 'Sie dürfen den Stundenplan dieser Lehrperson nicht einsehen.',
            });
          }

          const [shared] = await db
            .select({ classId: teachingAssignments.classId })
            .from(teachingAssignments)
            .where(
              and(
                eq(teachingAssignments.teacherId, tid),
                inArray(teachingAssignments.classId, myClassIds),
              ),
            );

          if (!shared) {
            return reply.status(403).send({
              error: 'Sie dürfen den Stundenplan dieser Lehrperson nicht einsehen.',
            });
          }
        }
      }

      // `id` breaks ties so pages do not reshuffle when two rows share a slot (team teaching).
      const lessons = await db
        .select()
        .from(timetableLessons)
        .where(eq(timetableLessons.teacherId, tid))
        .orderBy(timetableLessons.dayOfWeek, timetableLessons.period, timetableLessons.id)
        .limit(parsed.page.limit)
        .offset(parsed.page.offset);

      return reply.send(lessons);
    },
  );
};
