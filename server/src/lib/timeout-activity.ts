/**
 * "Is this pupil sitting in the Lernwerkstatt right now?"
 *
 * A Time-Out normally releases itself at the bell: `expires_at` is stamped when it is
 * issued, the sweeper closes the row from the same column, and `GET /api/timeouts/active`
 * filters on it. A Time-Out recorded *outside* the bell schedule has no lesson end to expire
 * at, so `timeoutExpiry()` returns `null` and the column stays empty - the documented
 * "needs manual release" state.
 *
 * The defect was that nothing bounded that state. A pupil recorded at 17:10 stayed "im
 * Time-Out" on the Lernwerkstatt board and in the Alle-Klassen overview on every following
 * day, because `expires_at IS NULL` was read as "still active" with no age check at all.
 * Nobody is in the room the next morning, so a null-expiry incident from an earlier day is
 * history, not a current state.
 *
 * The boundary is the start of the local **calendar** day, not the end of the school day: a
 * Time-Out issued at 17:10 and still supervised at 18:00 must keep showing, and only the new
 * day makes it stale. The row itself stays `status = 'active'` - clearing it is a human
 * decision on the official record, not something a read path may rewrite.
 */

/**
 * Midnight at the start of the current local day.
 *
 * `GET /api/timeouts/active` expresses the same boundary as `date_trunc('day', NOW())` so
 * the SQL and this helper agree. Both are "local" by the same convention the bell schedule,
 * the sweeper and every other timestamp comparison in this codebase already use (see
 * `bellScheduleTimezoneWarning()`).
 */
export function currentTimeOutCutoff(now: Date = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  return cutoff;
}

/** The shape the read paths hold: neither field is trusted to be a Date. */
export interface TimeOutActivityRow {
  status: string;
  expiresAt: Date | string | null | undefined;
  sentAt: Date | string;
}

/**
 * Is this incident still in force at `now`?
 *
 * - Not `active` -> no (a resolved row is history by definition).
 * - Has an expiry -> yes only while it is in the future; an unreadable expiry fails closed,
 *   because it cannot prove the pupil is still in the room.
 * - No expiry (recorded outside the bell schedule) -> yes until the next local midnight.
 */
export function isCurrentTimeOut(
  incident: TimeOutActivityRow,
  now: Date = new Date(),
): boolean {
  if (incident.status !== 'active') return false;

  if (incident.expiresAt != null) {
    const expiry = new Date(incident.expiresAt).getTime();
    return Number.isFinite(expiry) && expiry > now.getTime();
  }

  const sent = new Date(incident.sentAt).getTime();
  return Number.isFinite(sent) && sent >= currentTimeOutCutoff(now).getTime();
}
