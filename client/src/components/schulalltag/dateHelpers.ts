export const RETROACTIVE_TIMEOUT_DAYS = 7;

export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface DayIncidentSummaryLike {
  id: string;
  sentAt: string;
  taskAssignment?: string | null;
  sentByTeacherShort?: string | null;
  sentByTeacherName?: string | null;
}

export function formatSameDayIncidentsPrompt(
  pupilName: string,
  dateStr: string,
  incidents: DayIncidentSummaryLike[],
): { title: string; message: string; summaryLine: string } {
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr.split('-').reverse().join('.')
    : dateStr;
  const entries = incidents.slice(0, 3).map((item) => {
    const parsed = Date.parse(item.sentAt);
    const timeLabel = Number.isFinite(parsed)
      ? new Date(parsed).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })
      : '';
    const teacher = item.sentByTeacherShort || item.sentByTeacherName || 'Lehrkraft';
    const note = item.taskAssignment?.trim() ? ` – „${item.taskAssignment.trim()}“` : '';
    return `${timeLabel ? `${timeLabel} Uhr · ` : ''}${teacher}${note}`;
  });
  const summaryLine = entries.join('; ');
  const extraCount = incidents.length > 3 ? ` (+${incidents.length - 3} weitere)` : '';
  return {
    title: 'Schüler*in für diesen Tag bereits gemeldet',
    summaryLine: `${summaryLine}${extraCount}`,
    message: `${pupilName} ist für den ${formattedDate} bereits für ein Time-Out gemeldet (${summaryLine}${extraCount}). Handelt es sich um denselben Vorfall?`,
  };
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

export interface PeriodWindow {
  period: number;
  startMin: number;
  endMin: number;
}

const PERIOD_WINDOWS: readonly PeriodWindow[] = [
  { period: 1, startMin: 7 * 60 + 45, endMin: 8 * 60 + 35 },
  { period: 2, startMin: 8 * 60 + 40, endMin: 9 * 60 + 30 },
  { period: 3, startMin: 9 * 60 + 45, endMin: 10 * 60 + 35 },
  { period: 4, startMin: 10 * 60 + 40, endMin: 11 * 60 + 30 },
  { period: 5, startMin: 11 * 60 + 35, endMin: 12 * 60 + 25 },
  { period: 6, startMin: 12 * 60 + 30, endMin: 13 * 60 + 20 },
  { period: 7, startMin: 13 * 60 + 25, endMin: 14 * 60 + 15 },
  { period: 8, startMin: 14 * 60 + 20, endMin: 15 * 60 + 10 },
  { period: 9, startMin: 15 * 60 + 15, endMin: 16 * 60 + 5 },
  { period: 10, startMin: 16 * 60 + 10, endMin: 17 * 60 + 0 },
];

export function lessonStatusAt(
  now: Date = new Date(),
  periodTimes?: readonly PeriodWindow[] | null,
): ClientLessonStatus {
  const windows = periodTimes && periodTimes.length > 0 ? periodTimes : PERIOD_WINDOWS;
  const dayOfWeek = now.getDay();
  const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (isWeekday) {
    const active = windows.find((p) => nowMinutes >= p.startMin && nowMinutes <= p.endMin);
    if (active) {
      return {
        inActiveLesson: true,
        activePeriod: active.period,
        suggestedDate: localDateKey(now),
        suggestedPeriod: active.period,
      };
    }

    const completed = [...windows].reverse().find((p) => nowMinutes > p.endMin);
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
  const defaultPeriod = windows.find((p) => p.period === 6)?.period ?? windows[0]!.period;
  return {
    inActiveLesson: false,
    activePeriod: null,
    suggestedDate: localDateKey(prev),
    suggestedPeriod: defaultPeriod,
  };
}
