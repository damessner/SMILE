import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatElapsedMinutes, lessonStatusAt } from './dateHelpers';

describe('formatElapsedMinutes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats elapsed minutes using the provided nowMs timestamp', () => {
    const sentAt = '2026-10-12T08:00:00.000Z';
    const nowMs = Date.parse('2026-10-12T08:07:20.000Z');
    expect(formatElapsedMinutes(sentAt, nowMs)).toBe('7 min');
  });

  it('rounds to the nearest minute', () => {
    const sentAt = '2026-10-12T08:00:00.000Z';
    const nowMs = Date.parse('2026-10-12T08:02:31.000Z');
    expect(formatElapsedMinutes(sentAt, nowMs)).toBe('3 min');
  });

  it('clamps zero and negative clock-skew differences to 1 min', () => {
    const sentAt = '2026-10-12T08:10:00.000Z';
    expect(formatElapsedMinutes(sentAt, Date.parse(sentAt))).toBe('1 min');
    expect(formatElapsedMinutes(sentAt, Date.parse('2026-10-12T08:05:00.000Z'))).toBe('1 min');
  });

  it('returns aktiv for invalid timestamps or non-finite nowMs', () => {
    expect(formatElapsedMinutes('')).toBe('aktiv');
    expect(formatElapsedMinutes('not-a-date', Date.parse('2026-10-12T08:10:00.000Z'))).toBe(
      'aktiv',
    );
    expect(formatElapsedMinutes('2026-10-12T08:00:00.000Z', Number.NaN)).toBe('aktiv');
  });

  it('defaults nowMs to Date.now() when omitted', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:04:00.000Z'));
    expect(formatElapsedMinutes('2026-10-12T08:00:00.000Z')).toBe('4 min');
  });
});

describe('lessonStatusAt', () => {
  // 2026-10-07 is a Wednesday.
  const wednesdayAt = (hours: number, minutes: number) => new Date(2026, 9, 7, hours, minutes, 0, 0);

  it('classifies 09:38 as morning break and suggests period 2', () => {
    expect(lessonStatusAt(wednesdayAt(9, 38))).toEqual({
      inActiveLesson: false,
      activePeriod: null,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 2,
    });
  });

  it('classifies 09:45 and 10:35 as active period 3', () => {
    expect(lessonStatusAt(wednesdayAt(9, 45))).toEqual({
      inActiveLesson: true,
      activePeriod: 3,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 3,
    });
    expect(lessonStatusAt(wednesdayAt(10, 35))).toEqual({
      inActiveLesson: true,
      activePeriod: 3,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 3,
    });
  });

  it('classifies 10:36 as break after period 3 and suggests period 3', () => {
    expect(lessonStatusAt(wednesdayAt(10, 36))).toEqual({
      inActiveLesson: false,
      activePeriod: null,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 3,
    });
  });

  it('uses provided server periodTimes instead of the local fallback schedule', () => {
    const customSchedule = [
      { period: 1, startMin: 8 * 60, endMin: 8 * 60 + 50 },
      { period: 2, startMin: 9 * 60, endMin: 9 * 60 + 50 },
    ];
    expect(lessonStatusAt(wednesdayAt(9, 38), customSchedule)).toEqual({
      inActiveLesson: true,
      activePeriod: 2,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 2,
    });
  });

  it('falls back to the aligned local schedule when periodTimes is null or empty', () => {
    expect(lessonStatusAt(wednesdayAt(9, 38), null)).toEqual({
      inActiveLesson: false,
      activePeriod: null,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 2,
    });
    expect(lessonStatusAt(wednesdayAt(9, 45), [])).toEqual({
      inActiveLesson: true,
      activePeriod: 3,
      suggestedDate: '2026-10-07',
      suggestedPeriod: 3,
    });
  });

  it('falls back to previous school day period 6 on weekends and before first bell', () => {
    // Monday 2026-10-05 07:30 -> Friday 2026-10-02
    expect(lessonStatusAt(new Date(2026, 9, 5, 7, 30, 0, 0))).toEqual({
      inActiveLesson: false,
      activePeriod: null,
      suggestedDate: '2026-10-02',
      suggestedPeriod: 6,
    });
    // Sunday 2026-10-11 10:00 -> Friday 2026-10-09
    expect(lessonStatusAt(new Date(2026, 9, 11, 10, 0, 0, 0))).toEqual({
      inActiveLesson: false,
      activePeriod: null,
      suggestedDate: '2026-10-09',
      suggestedPeriod: 6,
    });
  });
});
