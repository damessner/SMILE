/**
 * The school's bell schedule, and the one clock that answers "which lesson is running
 * right now?".
 *
 * This used to live inside `routes/timetable.ts` as a module-private constant. It cannot
 * stay there: the Lernwerkstatt duty lookup has to ask the same question ("which period is
 * it?") to find the teacher on duty, and a second copy of the bell schedule is a second
 * answer waiting to drift. Both callers now read this file.
 *
 * All times are local school time, which is how the timetable, the duty roster and the
 * bell have always been reasoned about in this school.
 */

export interface PeriodTime {
  period: number;
  start: string;
  end: string;
  startMin: number;
  endMin: number;
}

export const PERIOD_TIMES: PeriodTime[] = [
  { period: 1, start: '07:45', end: '08:35', startMin: 7 * 60 + 45, endMin: 8 * 60 + 35 },
  { period: 2, start: '08:40', end: '09:30', startMin: 8 * 60 + 40, endMin: 9 * 60 + 30 },
  { period: 3, start: '09:45', end: '10:35', startMin: 9 * 60 + 45, endMin: 10 * 60 + 35 },
  { period: 4, start: '10:40', end: '11:30', startMin: 10 * 60 + 40, endMin: 11 * 60 + 30 },
  { period: 5, start: '11:35', end: '12:25', startMin: 11 * 60 + 35, endMin: 12 * 60 + 25 },
  { period: 6, start: '12:30', end: '13:20', startMin: 12 * 60 + 30, endMin: 13 * 60 + 20 },
  { period: 7, start: '13:25', end: '14:15', startMin: 13 * 60 + 25, endMin: 14 * 60 + 15 },
  { period: 8, start: '14:20', end: '15:10', startMin: 14 * 60 + 20, endMin: 15 * 60 + 10 },
  { period: 9, start: '15:15', end: '16:05', startMin: 15 * 60 + 15, endMin: 16 * 60 + 5 },
  { period: 10, start: '16:10', end: '17:00', startMin: 16 * 60 + 10, endMin: 17 * 60 },
];

export interface CurrentPeriod {
  /** ISO weekday as `timetable_lessons.day_of_week` stores it: 1=Mo … 5=Fr. */
  dayOfWeek: number;
  period: number;
  periodInfo: PeriodTime;
  /**
   * False outside the bell schedule and at weekends. Callers that grant school-wide
   * authority (Lernwerkstatt duty) must refuse when this is false — a duty roster read at
   * 22:00 must not match Monday's period 10.
   */
  isSchoolHours: boolean;
}

/**
 * IANA zone the bell schedule, the duty roster and the timeout expiry are expressed in.
 *
 * `currentPeriod` reads the *server-local* clock (`Date#getHours`), so this only holds
 * when the host actually runs in this zone. Nothing in the deploy scripts sets it — a
 * container left on UTC silently shifts every period and every duty lookup by the UTC
 * offset. `bellScheduleTimezoneWarning()` turns that silent shift into a boot warning.
 */
const SCHOOL_TIME_ZONE = 'Europe/Vienna';

/**
 * Non-null when the host timezone disagrees with the bell schedule.
 *
 * Pure apart from reading the runtime zone, so the boot path can warn and tests can
 * pin the wording without starting a server.
 */
export function bellScheduleTimezoneWarning(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === SCHOOL_TIME_ZONE) return null;
  return (
    `System timezone is ${zone ?? 'unknown'}, but the bell schedule, Lernwerkstatt duty ` +
    `and timeout expiry are ${SCHOOL_TIME_ZONE} local time. Set the container timezone ` +
    `("timedatectl set-timezone Europe/Vienna") or the duty roster will be off by the UTC offset.`
  );
}

/**
 * Which lesson is running right now.
 *
 * During a break the *next* period is reported, because that is the lesson whose teacher
 * is about to need the room. Outside the school day the nearest period is reported with
 * `isSchoolHours: false` so callers can refuse rather than guess.
 */
export function currentPeriod(now: Date): CurrentPeriod {
  let dayOfWeek = now.getDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  if (isWeekend) dayOfWeek = 1;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  let matchedPeriod: PeriodTime | null = null;
  let isSchoolHours = false;

  for (let i = 0; i < PERIOD_TIMES.length; i++) {
    const p = PERIOD_TIMES[i]!;
    if (nowMinutes >= p.startMin && nowMinutes <= p.endMin) {
      matchedPeriod = p;
      isSchoolHours = !isWeekend;
      break;
    }
    const next = PERIOD_TIMES[i + 1];
    if (next && nowMinutes > p.endMin && nowMinutes < next.startMin) {
      matchedPeriod = next;
      isSchoolHours = !isWeekend;
      break;
    }
  }

  if (!matchedPeriod) {
    matchedPeriod =
      nowMinutes < PERIOD_TIMES[0]!.startMin
        ? PERIOD_TIMES[0]!
        : PERIOD_TIMES[PERIOD_TIMES.length - 1]!;
  }

  return { dayOfWeek, period: matchedPeriod.period, periodInfo: matchedPeriod, isSchoolHours };
}

/**
 * When a time-out created at `now` should expire.
 * - During a lesson -> end of the current period.
 * - During a break -> end of the next period.
 * - Outside school hours or on weekends -> null (requires manual release).
 *
 * The lesson window is end-inclusive (`currentPeriod` counts the bell minute as part of the
 * lesson), so a time-out issued at 10:35:00 has a computed release of 10:35:00 - already
 * past. `POST /api/timeouts` stored it, `/active` filtered it out (`expires_at > NOW()`) and
 * the sweeper auto-resolved it within a minute, while the incident still counted toward the
 * 3/6/9 escalation. That happened in the minute after every one of the ten bells. A release
 * that is not in the future is therefore rolled forward to the next period's end, which is
 * the same rule the break case already uses.
 */
export function timeoutExpiry(now: Date = new Date()): Date | null {
  const cur = currentPeriod(now);
  if (!cur.isSchoolHours) return null;
  const expiry = new Date(now);
  expiry.setHours(Math.floor(cur.periodInfo.endMin / 60), cur.periodInfo.endMin % 60, 0, 0);
  if (expiry.getTime() <= now.getTime()) {
    const next = PERIOD_TIMES.find((p) => p.period === cur.periodInfo.period + 1);
    // After the last bell there is no later release today; leaving the past instant here
    // matches the previous behaviour (the record is swept immediately) instead of parking
    // the pupil in Lernwerkstatt indefinitely.
    if (!next) return expiry;
    expiry.setHours(Math.floor(next.endMin / 60), next.endMin % 60, 0, 0);
  }
  return expiry;
}

export interface LessonStatus {
  inActiveLesson: boolean;
  activePeriod: number | null;
  suggestedDate: string;
  suggestedPeriod: number;
}

function formatLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Determine whether `now` falls inside an active lesson window (Mon-Fri bell
 * hours) and suggest the most plausible (date, period) slot when outside a lesson
 * (break, before/after school, or weekend).
 */
export function lessonStatusAt(now: Date = new Date()): LessonStatus {
  const dayOfWeek = now.getDay();
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (isWeekday) {
    const active = PERIOD_TIMES.find((p) => nowMinutes >= p.startMin && nowMinutes <= p.endMin);
    if (active) {
      return {
        inActiveLesson: true,
        activePeriod: active.period,
        suggestedDate: formatLocalYmd(now),
        suggestedPeriod: active.period,
      };
    }

    const completed = [...PERIOD_TIMES].reverse().find((p) => nowMinutes > p.endMin);
    if (completed) {
      return {
        inActiveLesson: false,
        activePeriod: null,
        suggestedDate: formatLocalYmd(now),
        suggestedPeriod: completed.period,
      };
    }
  }

  // Weekend or before 1st bell: fall back to the previous school day.
  const prev = new Date(now);
  const deltaDays = dayOfWeek === 0 ? 2 : dayOfWeek === 6 ? 1 : dayOfWeek === 1 ? 3 : 1;
  prev.setDate(prev.getDate() - deltaDays);
  const defaultPeriod = PERIOD_TIMES.find((p) => p.period === 6)?.period ?? PERIOD_TIMES[0]!.period;
  return {
    inActiveLesson: false,
    activePeriod: null,
    suggestedDate: formatLocalYmd(prev),
    suggestedPeriod: defaultPeriod,
  };
}
