import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatElapsedMinutes } from './dateHelpers';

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
