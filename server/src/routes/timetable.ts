import type { FastifyPluginAsync } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { timetableLessons } from '../db/schema.js';
import { badRequest, forbid, parseIdParam, requireAuth } from '../lib/guards.js';
// The bell schedule lives in lib/period-times.ts: the Lernwerkstatt duty lookup needs the
// same clock, and two copies of the timetable would eventually disagree about the period.
import { PERIOD_TIMES, currentPeriod, lessonStatusAt } from '../lib/period-times.js';

function determinePeriodAndDay(customDay?: number, customPeriod?: number, now: Date = new Date()) {
if (customDay && customPeriod) {
const pInfo = PERIOD_TIMES.find((p) => p.period === customPeriod) || PERIOD_TIMES[0]!;
return { dayOfWeek: customDay, period: customPeriod, periodInfo: pInfo, isSchoolHours: true };
}

return currentPeriod(now);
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

    const now = new Date();
    const { dayOfWeek, period, periodInfo, isSchoolHours } = determinePeriodAndDay(customDay, customPeriod, now);
    const lessonStatus = lessonStatusAt(now);

    if (!user.teacherId) {
      return reply.send({
        isTeacher: false,
        dayOfWeek,
        period,
        periodInfo,
        periodTimes: PERIOD_TIMES,
        lessonStatus,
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
      .where(and(eq(timetableLessons.teacherId, user.teacherId), eq(timetableLessons.dayOfWeek, dayOfWeek)))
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
      periodTimes: PERIOD_TIMES,
      lessonStatus,
      isSchoolHours,
      currentLesson,
      nextLesson,
      todayLessons,
      weekLessonsCount: weekLessons.length,
    });
  });
};
