import { and, eq, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { db, getPool } from '../db/index.js';
import { auditLogs, pupils, schoolClasses, timeoutIncidents } from '../db/schema.js';
import { broadcastToClass } from '../ws/live-sync.js';
import { LW_CLASS_ID } from './guards.js';
import { isRestoreInProgress } from './restore-lock.js';

export const AUTO_RESOLVE_NOTE = 'Automatisch beendet (Stundenende)';
export const AUTO_NO_SHOW_NOTE = 'Nicht erschienen (Stundenende)';

/** Tracks incident IDs that already emitted a one-time TIMEOUT_OVERDUE alert. */
const notifiedOverdueIds = new Set<string>();

export function resetOverdueNotificationsForTests(): void {
  notifiedOverdueIds.clear();
}

async function lookupIncidentNames(
  pupilId: number,
  classId: number,
): Promise<{ pupilName: string | null; className: string | null }> {
  try {
    if (typeof getPool !== 'function') return { pupilName: null, className: null };
    const pool = getPool();
    if (!pool || typeof pool.query !== 'function') return { pupilName: null, className: null };
    const res = await pool.query(
      `SELECT p.full_name AS pupil_name, sc.name AS class_name
         FROM pupils p
         JOIN school_classes sc ON sc.id = $2
        WHERE p.id = $1
        LIMIT 1`,
      [pupilId, classId],
    );
    const row = res.rows[0] as { pupil_name?: string | null; class_name?: string | null } | undefined;
    return {
      pupilName: row?.pupil_name ?? null,
      className: row?.class_name ?? null,
    };
  } catch {
    return { pupilName: null, className: null };
  }
}

/**
 * Sweep expired active timeouts:
 * - Checked-in rows (`arrived_at IS NOT NULL`) transition to `status = 'resolved'`
 *   with audit action `TIME_OUT_AUTO_RESOLVED` and broadcast `TIMEOUT_RESOLVED`.
 * - Unchecked rows (`arrived_at IS NULL`) transition to `status = 'no_show'`
 *   with audit action `TIME_OUT_AUTO_NO_SHOW` and broadcast `TIMEOUT_NO_SHOW`.
 *
 * Resolved by is set to NULL (audit_logs.actor_id is nullable; no invented actor).
 */
export async function sweepExpiredTimeouts(now: Date = new Date()): Promise<number> {
  // While a restore holds the gate the database is being replaced; an auto-resolve
  // UPDATE here would race the destructive step. Skip this tick, try again next round.
  if (isRestoreInProgress()) return 0;

  const resolved = await db
    .update(timeoutIncidents)
    .set({
      status: 'resolved',
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_RESOLVE_NOTE,
    })
    .where(
      and(
        eq(timeoutIncidents.status, 'active'),
        sql`${timeoutIncidents.arrivedAt} IS NOT NULL`,
        sql`${timeoutIncidents.expiresAt} IS NOT NULL`,
        lte(timeoutIncidents.expiresAt, now),
      ),
    )
    .returning();

  for (const incident of resolved) {
    notifiedOverdueIds.delete(incident.id);
    try {
      await db.insert(auditLogs).values({
        actorId: null,
        action: 'TIME_OUT_AUTO_RESOLVED',
        entity: 'timeout_incident',
        entityId: incident.id,
        payload: {
          pupilId: incident.pupilId,
          classId: incident.classId,
          expiredAt: incident.expiresAt,
        },
      });
    } catch (err) {
      console.error('Failed to log audit entry for auto-resolved timeout:', incident.id, err);
    }

    const { pupilName, className } = await lookupIncidentNames(incident.pupilId, incident.classId);
    const event = {
      type: 'TIMEOUT_RESOLVED' as const,
      classId: incident.classId,
      incident,
      pupilName,
      className,
      sentByTeacherId: incident.sentByTeacherId,
      resolvedByShort: null,
      resolutionNote: incident.resolutionNote ?? AUTO_RESOLVE_NOTE,
    };
    broadcastToClass(incident.classId, event);
    broadcastToClass(LW_CLASS_ID, event);
  }

  const noShows = await db
    .update(timeoutIncidents)
    .set({
      status: 'no_show',
      resolvedAt: now,
      resolvedBy: null,
      resolutionNote: AUTO_NO_SHOW_NOTE,
    })
    .where(
      and(
        eq(timeoutIncidents.status, 'active'),
        sql`${timeoutIncidents.arrivedAt} IS NULL`,
        sql`${timeoutIncidents.expiresAt} IS NOT NULL`,
        lte(timeoutIncidents.expiresAt, now),
      ),
    )
    .returning();

  for (const incident of noShows) {
    notifiedOverdueIds.delete(incident.id);
    try {
      await db.insert(auditLogs).values({
        actorId: null,
        action: 'TIME_OUT_AUTO_NO_SHOW',
        entity: 'timeout_incident',
        entityId: incident.id,
        payload: {
          pupilId: incident.pupilId,
          classId: incident.classId,
          expiredAt: incident.expiresAt,
        },
      });
    } catch (err) {
      console.error('Failed to log audit entry for auto-no-show timeout:', incident.id, err);
    }

    const { pupilName, className } = await lookupIncidentNames(incident.pupilId, incident.classId);
    const event = {
      type: 'TIMEOUT_NO_SHOW' as const,
      classId: incident.classId,
      incident,
      pupilName,
      className,
      sentByTeacherId: incident.sentByTeacherId,
      resolvedByShort: null,
      resolutionNote: incident.resolutionNote ?? AUTO_NO_SHOW_NOTE,
    };
    broadcastToClass(incident.classId, event);
    broadcastToClass(LW_CLASS_ID, event);
  }

  return resolved.length + noShows.length;
}

/**
 * Broadcasts a one-time `TIMEOUT_OVERDUE` WebSocket alert when an active referral
 * stays unchecked (`arrived_at IS NULL`) beyond the configured grace period.
 */
export async function sweepOverdueTimeouts(
  now: Date = new Date(),
  graceMinutes: number = config.timeoutTransitGraceMinutes,
): Promise<number> {
  if (isRestoreInProgress()) return 0;

  const cutoff = new Date(now.getTime() - graceMinutes * 60_000);
  const rows = await db
    .select({
      incident: timeoutIncidents,
      pupilName: pupils.fullName,
      className: schoolClasses.name,
    })
    .from(timeoutIncidents)
    .innerJoin(pupils, eq(pupils.id, timeoutIncidents.pupilId))
    .innerJoin(schoolClasses, eq(schoolClasses.id, timeoutIncidents.classId))
    .where(
      and(
        eq(timeoutIncidents.status, 'active'),
        sql`${timeoutIncidents.arrivedAt} IS NULL`,
        lte(timeoutIncidents.sentAt, cutoff),
        sql`(${timeoutIncidents.expiresAt} IS NULL OR ${timeoutIncidents.expiresAt} > ${now})`,
      ),
    );

  const activeOverdueIds = new Set(rows.map((row) => row.incident.id));
  for (const id of Array.from(notifiedOverdueIds)) {
    if (!activeOverdueIds.has(id)) {
      notifiedOverdueIds.delete(id);
    }
  }

  let notified = 0;
  for (const row of rows) {
    if (notifiedOverdueIds.has(row.incident.id)) continue;
    notifiedOverdueIds.add(row.incident.id);
    notified += 1;

    const event = {
      type: 'TIMEOUT_OVERDUE' as const,
      classId: row.incident.classId,
      incident: row.incident,
      pupilName: row.pupilName,
      className: row.className,
      sentByTeacherId: row.incident.sentByTeacherId,
      resolvedByShort: null,
      resolutionNote: null,
    };
    broadcastToClass(row.incident.classId, event);
    broadcastToClass(LW_CLASS_ID, event);
  }

  return notified;
}

export interface TimeoutSweeper {
  stop: () => void;
}

/**
 * Starts the periodic background sweeper.
 * Unrefs the timer so it never holds Node processes open in tests or worker scripts.
 */
export function startTimeoutSweeper(intervalMs = 60_000): TimeoutSweeper {
  const timer = setInterval(() => {
    sweepExpiredTimeouts()
      .then(() => sweepOverdueTimeouts())
      .catch((err) => {
        console.error('Error in timeout sweeper tick:', err);
      });
  }, intervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop: () => clearInterval(timer),
  };
}

/**
 * Registers the background sweeper on a Fastify instance, clearing it on server close.
 */
export function registerTimeoutSweeper(app: FastifyInstance, intervalMs = 60_000): TimeoutSweeper {
  const sweeper = startTimeoutSweeper(intervalMs);
  app.addHook('onClose', (_instance, done) => {
    sweeper.stop();
    done();
  });
  return sweeper;
}
