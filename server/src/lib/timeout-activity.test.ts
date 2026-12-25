import { describe, expect, it } from 'vitest';
import { currentTimeOutCutoff, isCurrentTimeOut } from './timeout-activity.js';

/**
 * The Lernwerkstatt board and the Alle-Klassen overview both asked "is this incident still
 * running?" and both answered `expires_at IS NULL -> yes`, forever. A Time-Out recorded
 * after the last bell has no expiry by design, so it stayed on screen every following day
 * until somebody remembered to release the pupil.
 *
 * These tests pin the boundary that replaces "forever" with "until the next day".
 */

/** Monday 2026-10-05, 10:00 local. */
const NOW = new Date(2026, 9, 5, 10, 0, 0, 0);

describe('currentTimeOutCutoff', () => {
  it('is local midnight of the current day', () => {
    const cutoff = currentTimeOutCutoff(NOW);
    expect(cutoff.getFullYear()).toBe(2026);
    expect(cutoff.getMonth()).toBe(9);
    expect(cutoff.getDate()).toBe(5);
    expect(cutoff.getHours()).toBe(0);
    expect(cutoff.getMinutes()).toBe(0);
    expect(cutoff.getSeconds()).toBe(0);
    expect(cutoff.getMilliseconds()).toBe(0);
  });

  it('does not mutate the date it was given', () => {
    const now = new Date(NOW);
    currentTimeOutCutoff(now);
    expect(now.getTime()).toBe(NOW.getTime());
  });
});

describe('isCurrentTimeOut', () => {
  it('keeps a bell-released incident alive until its expiry', () => {
    expect(
      isCurrentTimeOut(
        {
          status: 'active',
          sentAt: new Date(2026, 9, 5, 10, 0),
          expiresAt: new Date(2026, 9, 5, 10, 35),
        },
        NOW,
      ),
    ).toBe(true);
  });

  it('drops a bell-released incident once the expiry has passed', () => {
    expect(
      isCurrentTimeOut(
        {
          status: 'active',
          sentAt: new Date(2026, 9, 5, 10, 0),
          expiresAt: new Date(2026, 9, 5, 9, 0),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it('keeps an incident without an expiry for the rest of its own day', () => {
    // 17:10 the same day: the pupil may well still be supervised.
    expect(
      isCurrentTimeOut(
        { status: 'active', sentAt: new Date(2026, 9, 5, 17, 10), expiresAt: null },
        NOW,
      ),
    ).toBe(true);
    // 23:59 the same day is still the same day.
    expect(
      isCurrentTimeOut(
        { status: 'active', sentAt: new Date(2026, 9, 5, 23, 59), expiresAt: null },
        NOW,
      ),
    ).toBe(true);
  });

  it('stops treating an incident without an expiry as current the next day', () => {
    // The reported defect: recorded at 17:10, still "im Time-Out" at breakfast.
    expect(
      isCurrentTimeOut(
        { status: 'active', sentAt: new Date(2026, 9, 4, 17, 10), expiresAt: null },
        NOW,
      ),
    ).toBe(false);
  });

  it('never reports a resolved incident, whatever its timestamps say', () => {
    expect(
      isCurrentTimeOut(
        { status: 'resolved', sentAt: new Date(2026, 9, 5, 9, 0), expiresAt: null },
        NOW,
      ),
    ).toBe(false);
    expect(
      isCurrentTimeOut(
        {
          status: 'resolved',
          sentAt: new Date(2026, 9, 5, 9, 0),
          expiresAt: new Date(2026, 9, 5, 12, 0),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it('fails closed on an unreadable expiry instead of leaving the pupil on the board', () => {
    expect(
      isCurrentTimeOut(
        { status: 'active', sentAt: new Date(2026, 9, 5, 9, 0), expiresAt: 'not-a-date' },
        NOW,
      ),
    ).toBe(false);
  });

  it('accepts the ISO strings the API layer hands over', () => {
    expect(
      isCurrentTimeOut(
        {
          status: 'active',
          sentAt: '2026-10-05T09:00:00.000Z',
          expiresAt: '2026-10-05T20:00:00.000Z',
        },
        NOW,
      ),
    ).toBe(true);
  });
});
