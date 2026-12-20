export const RETROACTIVE_TIMEOUT_DAYS = 7;

export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function earliestRetroactiveDateKey(): string {
  const date = new Date();
  date.setDate(date.getDate() - (RETROACTIVE_TIMEOUT_DAYS - 1));
  return localDateKey(date);
}

export function formatElapsedMinutes(isoDate: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed) || !Number.isFinite(nowMs)) return 'aktiv';
  const mins = Math.max(1, Math.round((nowMs - parsed) / 60000));
  return `${mins} min`;
}

export interface ClientLessonStatus {
  inActiveLesson: boolean;
  activePeriod: number | null;
  suggestedDate: string;
  suggestedPeriod: number;
}

const PERIOD_WINDOWS = [
  { period: 1, startMin: 7 * 60 + 45, endMin: 8 * 60 + 35 },
  { period: 2, startMin: 8 * 60 + 40, endMin: 9 * 60 + 30 },
  { period: 3, startMin: 9 * 60 + 35, endMin: 10 * 60 + 25 },
  { period: 4, startMin: 10 * 60 + 40, endMin: 11 * 60 + 30 },
  { period: 5, startMin: 11 * 60 + 35, endMin: 12 * 60 + 25 },
  { period: 6, startMin: 12 * 60 + 30, endMin: 13 * 60 + 20 },
  { period: 7, startMin: 13 * 60 + 25, endMin: 14 * 60 + 15 },
  { period: 8, startMin: 14 * 60 + 20, endMin: 15 * 60 + 10 },
  { period: 9, startMin: 15 * 60 + 15, endMin: 16 * 60 + 5 },
  { period: 10, startMin: 16 * 60 + 10, endMin: 17 * 60 + 0 },
] as const;

export function lessonStatusAt(now: Date = new Date()): ClientLessonStatus {
  const dayOfWeek = now.getDay();
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (isWeekday) {
    const active = PERIOD_WINDOWS.find((p) => nowMinutes >= p.startMin && nowMinutes <= p.endMin);
    if (active) {
      return {
        inActiveLesson: true,
        activePeriod: active.period,
        suggestedDate: localDateKey(now),
        suggestedPeriod: active.period,
      };
    }

    const completed = [...PERIOD_WINDOWS].reverse().find((p) => nowMinutes > p.endMin);
    if (completed) {
      return {
        inActiveLesson: false,
        activePeriod: null,
        suggestedDate: localDateKey(now),
        suggestedPeriod: completed.period,
      };
    }
  }

  const prev = new Date(now);
  const deltaDays = dayOfWeek === 0 ? 2 : dayOfWeek === 6 ? 1 : dayOfWeek === 1 ? 3 : 1;
  prev.setDate(prev.getDate() - deltaDays);
  return {
    inActiveLesson: false,
    activePeriod: null,
    suggestedDate: localDateKey(prev),
    suggestedPeriod: 6,
  };
}
