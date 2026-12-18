import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, getPool } from '../db/index.js';
import { auditLogs, behaviorCards, teachers, timeoutEscalations, timeoutIncidents } from '../db/schema.js';
import { combineTagAndNote, validateBehaviorTag } from '../lib/behavior-tags.js';
import { buildUtf8Csv } from '../lib/csv.js';
import { config } from '../config.js';
import {
assertPasswordCurrent,
badRequest,
findPupilInClass,
forbid,
getClassAccess,
getPupil,
getTeacher,
hasPersistedTeacherActor,
isHeadmasterUser,
isSchoolLeader,
mayRecordBehaviourSchoolWide,
LW_CLASS_ID,
MAX_POSTGRES_INTEGER,
parseIdParam,
parseUuidParam,
requireAuth,
safeTeacherId,
type Identity,
} from '../lib/guards.js';
import { canActOnTimeout, timeoutVisibility } from '../lib/lw-duty.js';
import { timeoutExpiry } from '../lib/period-times.js';
import { resolveRetroactiveOccurrence } from '../lib/retroactive-timeout.js';
import { broadcastToClass } from '../ws/live-sync.js';
import {
  queueWebUntisClassregEvent,
  reconcileWebUntisClassregDeletion,
} from '../lib/webuntis/sync.js';
import { loadWebUntisActorSyncConfig } from '../lib/webuntis/actor-sync.js';
import {
  queueClassEventNotification,
  queueTimeoutEscalationNotification,
  queueTimeoutEscalationUpdateNotification,
  type TimeoutEscalationUpdateAction,
} from '../lib/notification-events.js';
import {
  extractIdempotencyKey,
  lookupIdempotentResponse,
  storeIdempotentResponse,
} from '../lib/idempotency.js';

type EscalationStatus = 'open' | 'contact_pending' | 'scheduled' | 'completed';
type ContactChannel = 'phone' | 'email' | 'in_person' | 'other';

function parseOptionalIsoDate(
  raw: string | null | undefined,
): { provided: false } | { provided: true; invalid: true } | { provided: true; invalid: false; value: Date | null } {
  if (raw === undefined) return { provided: false };
  if (raw === null || raw.trim() === '') return { provided: true, invalid: false, value: null };
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { provided: true, invalid: true };
  return { provided: true, invalid: false, value: parsed };
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

class RetroactiveTimeoutAlreadyRecorded extends Error {
  constructor() {
    super('Für diese Stunde ist für diesen Schüler bereits ein Time-Out erfasst.');
    this.name = 'RetroactiveTimeoutAlreadyRecorded';
  }
}

function isUniqueConstraintError(error: unknown, indexName: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const pg = error as { code?: string; constraint?: string };
  return pg.code === '23505' && (!pg.constraint || pg.constraint === indexName);
}

interface TimeoutBroadcastMeta {
  pupilName: string | null;
  className: string | null;
  sentByTeacherId: number;
  resolvedByShort: string | null;
  resolutionNote: string | null;
}

async function loadTimeoutBroadcastMeta(
  incident: {
    pupilId: number;
    classId: number;
    sentByTeacherId: number;
    resolutionNote?: string | null;
  },
  actorTeacherId: number | null | undefined,
): Promise<TimeoutBroadcastMeta> {
  let pupilName: string | null = null;
  let className: string | null = null;
  let resolvedByShort: string | null = null;
  try {
    const res = await getPool().query(
      `SELECT p.full_name AS pupil_name,
              sc.name AS class_name,
              t.short_name AS actor_short
         FROM pupils p
         JOIN school_classes sc ON sc.id = $2
         LEFT JOIN teachers t ON t.id = $3
        WHERE p.id = $1
        LIMIT 1`,
      [incident.pupilId, incident.classId, actorTeacherId ?? null],
    );
    const row = res.rows[0] as
      | { pupil_name?: string | null; class_name?: string | null; actor_short?: string | null }
      | undefined;
    pupilName = row?.pupil_name ?? null;
    className = row?.class_name ?? null;
    resolvedByShort = row?.actor_short ?? null;
  } catch {
    // Non-fatal: still broadcast the incident row even if metadata lookup fails.
  }
  return {
    pupilName,
    className,
    sentByTeacherId: incident.sentByTeacherId,
    resolvedByShort,
    resolutionNote: incident.resolutionNote ?? null,
  };
}

export const timeoutRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * POST /api/timeouts — send a pupil to the Lernwerkstatt.
   *
   * `taskAssignment` is required for a disciplinary `timeout` (which also files the
   * linked red card). A `cooldown` is a consequence-free referral: it records a
   * note-only card and a Lernwerkstatt incident, creates no red card, and does not
   * count toward timeout escalation milestones or behaviour stages.
   *
   * Writes happen in one transaction so a pupil can never end up with a card but no
   * Lernwerkstatt record (the previous two-step write could fail halfway).
   */
  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['pupilId', 'classId'],
          additionalProperties: false,
          properties: {
            pupilId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            kind: { enum: ['timeout', 'cooldown'] },
            taskAssignment: { type: 'string', nullable: true, maxLength: 2000 },
            tagId: { type: 'string', nullable: true, maxLength: 64 },
            retroactive: { type: 'boolean' },
            retroactiveDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            retroactivePeriod: { type: 'integer', minimum: 1, maximum: 10 },
          },
        },
      },
    },
    async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const idempotencyKey = extractIdempotencyKey(request);
    if (idempotencyKey) {
      const cached = await lookupIdempotentResponse(user.id, idempotencyKey);
      if (cached) {
        return reply.status(cached.statusCode).send(cached.body);
      }
    }

    const {
      pupilId,
      classId,
      kind: rawKind,
      taskAssignment,
      tagId,
      retroactive,
      retroactiveDate,
      retroactivePeriod,
    } = (request.body ?? {}) as {
      pupilId?: number;
      classId?: number;
      kind?: 'timeout' | 'cooldown';
      taskAssignment?: string | null;
      tagId?: string | null;
      retroactive?: boolean;
      retroactiveDate?: string;
      retroactivePeriod?: number;
    };
    const kind = rawKind ?? 'timeout';
    const isCooldown = kind === 'cooldown';
    const isRetroactive = retroactive === true;

    if (!pupilId || !classId) {
      return badRequest(reply, 'Schüler*in und Klasse sind zwingend erforderlich.');
    }
    if (isRetroactive && isCooldown) {
      return badRequest(reply, 'Ein Cool-Down kann nicht nachträglich erfasst werden.');
    }
    let occurrence = null;
    if (isRetroactive) {
      if (!retroactiveDate || !retroactivePeriod) {
        return badRequest(reply, 'Für einen Nachtrag sind Datum und Schulstunde erforderlich.');
      }
      const resolved = resolveRetroactiveOccurrence(
        retroactiveDate,
        retroactivePeriod,
        new Date(),
        config.retroactiveTimeoutMaxDays,
      );
      if (!resolved.ok) return badRequest(reply, resolved.error);
      occurrence = resolved.occurrence;
    }
    const cleanTask = taskAssignment?.trim() ?? '';
    let selectedTag: { id: string; label: string } | null = null;
    if (tagId !== undefined && tagId !== null && tagId.trim() !== '') {
      const validation = await validateBehaviorTag(tagId, kind);
      if (!validation.ok) {
        return badRequest(reply, validation.error);
      }
      selectedTag = { id: validation.tag.id, label: validation.tag.label };
    }
    if (!isCooldown && !cleanTask && !selectedTag) {
      return badRequest(
        reply,
        'Für ein Time-Out ist ein Verhaltenstag oder ein konkreter Arbeitsauftrag erforderlich.',
      );
    }
    const storedTask = cleanTask || selectedTag?.label || 'Cool-Down';
    const combinedNote = combineTagAndNote(selectedTag?.label, cleanTask) ?? storedTask;
    if (storedTask.length > 2000) return badRequest(reply, 'Der Arbeitsauftrag ist zu lang.');

    const access = await getClassAccess(user, classId);
    if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });

    // Same school-wide behaviour policy as the card route: supervision and break
    // duty must be able to send a pupil from any class to the Lernwerkstatt. The
    // audit row below records that this was a cross-class action.
    const crossClass = !access.canRecord;
    if (crossClass && !mayRecordBehaviourSchoolWide(user, config.behaviourSchoolWide)) {
      return reply.status(403).send({
        error: 'Sie unterrichten diese Klasse nicht und dürfen dort kein Time-Out auslösen.',
      });
    }

    const pupil = await findPupilInClass(pupilId, classId);
    if (!pupil) return badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');

    // `behavior_cards.teacher_id` and `timeout_incidents.sent_by_teacher_id` are NOT NULL
    // foreign keys. The former `?? 0` wrote a phantom teacher row instead of failing, so a
    // card could be attributed to nobody. An account without a persisted teacher record
    // cannot be the actor of this write, so refuse before anything is inserted.
    // Bound to a const so the `is number` narrowing survives into the transaction callback.
    const actorId = user.teacherId;
    if (!hasPersistedTeacherActor(actorId)) {
      return reply.status(503).send({
        error:
          'Das Auslösen eines Time-Outs ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
        code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
      });
    }

    let result: {
      cooldownCard: typeof behaviorCards.$inferSelect | null;
      incident: typeof timeoutIncidents.$inferSelect | undefined;
      totalTimeouts: number;
      isEscalationTriggered: boolean;
    };
    try {
      result = await db.transaction(async (tx) => {
        if (isRetroactive && occurrence) {
          if (typeof (tx as { execute?: unknown }).execute === 'function') {
            await tx.execute(sql`SELECT pg_advisory_xact_lock(${pupilId}, ${classId})`);
          }
          const [duplicate] = await tx
            .select({ id: timeoutIncidents.id })
            .from(timeoutIncidents)
            .where(
              and(
                eq(timeoutIncidents.pupilId, pupilId),
                eq(timeoutIncidents.classId, classId),
                eq(timeoutIncidents.kind, 'timeout'),
                eq(timeoutIncidents.sentAt, occurrence.occurredAt),
              ),
            )
            .limit(1);
          if (duplicate) {
            throw new RetroactiveTimeoutAlreadyRecorded();
          }
        }

        // A Time-Out is its own consequence. It does NOT create a red card:
        // only an explicit red card demotes the rank.
        let cooldownCard: typeof behaviorCards.$inferSelect | null = null;

      if (isCooldown) {
        const [card] = await tx
          .insert(behaviorCards)
          .values({
            pupilId,
            classId,
            teacherId: actorId,
            cardType: 'cooldown',
            tagId: selectedTag?.id ?? null,
            note: cleanTask ? `[COOL-DOWN LW] ${cleanTask}` : '[COOL-DOWN LW]',
          })
          .returning();
        cooldownCard = card ?? null;
      }

      const [incident] = await tx
        .insert(timeoutIncidents)
        .values({
          pupilId,
          classId,
          sentByTeacherId: actorId,
          taskAssignment: storedTask,
          tagId: selectedTag?.id ?? null,
          kind,
          status: isRetroactive ? 'resolved' : 'active',
          redCardId: null,
          ...(isRetroactive && occurrence
            ? {
                sentAt: occurrence.occurredAt,
                recordedAt: new Date(),
                retroactive: true,
                resolvedAt: occurrence.periodEnd,
                resolvedBy: actorId,
                resolutionNote: 'Nachträglich erfasst',
                expiresAt: occurrence.periodEnd,
              }
            : { expiresAt: timeoutExpiry() }),
        })
        .returning();

      // A Cool-Down is intentionally consequence-free: it must not advance the
      // 3/6/9 escalation ladder. Only real Time-Outs are counted.
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(timeoutIncidents)
        .where(and(
          eq(timeoutIncidents.pupilId, pupilId),
          eq(timeoutIncidents.kind, 'timeout'),
        ));
      const totalTimeouts = countRow?.count ?? 0;
      const isEscalationTriggered =
        !isCooldown &&
        totalTimeouts > 0 &&
        totalTimeouts % config.escalationStep === 0;

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: isCooldown
          ? 'COOLDOWN_ISSUED'
          : isRetroactive
            ? 'TIMEOUT_RETROACTIVE_RECORDED'
            : 'TIMEOUT_ISSUED',
        entity: 'pupil',
        entityId: String(pupilId),
        payload: {
          classId,
          kind,
          taskAssignment: storedTask,
          tagId: selectedTag?.id ?? null,
          tagLabel: selectedTag?.label ?? null,
          redCardId: null,
          cooldownCardId: cooldownCard?.id ?? null,
          totalTimeouts,
          isEscalationTriggered,
          retroactive: isRetroactive,
          crossClass,
          ...(occurrence
            ? {
                period: occurrence.period,
                occurredAt: occurrence.occurredAt.toISOString(),
                recordedAt: new Date().toISOString(),
              }
            : {}),
        },
      });

        return { cooldownCard, incident, totalTimeouts, isEscalationTriggered };
      });
    } catch (error) {
      if (
        error instanceof RetroactiveTimeoutAlreadyRecorded ||
        isUniqueConstraintError(error, 'timeout_incidents_retroactive_slot_uidx')
      ) {
        return reply.status(409).send({
          error: 'Für diese Stunde ist für diesen Schüler bereits ein Time-Out erfasst.',
          code: 'TIMEOUT_ALREADY_RECORDED',
        });
      }
      throw error;
    }

    if (!isCooldown) {
      queueClassEventNotification({
        type: 'timeout',
        classId,
        pupilId,
        pupilName: pupil.fullName,
        teacherId: actorId,
        note: combinedNote,
        occurredAt: occurrence?.occurredAt,
        retroactive: isRetroactive,
      });
    }
    if (result.cooldownCard) {
      broadcastToClass(classId, {
        type: 'CARD_ISSUED',
        card: { ...result.cooldownCard, tagLabel: selectedTag?.label ?? null },
        alertTriggered: false,
      });
      queueClassEventNotification({
        type: 'cooldown',
        classId,
        pupilId,
        pupilName: pupil.fullName,
        teacherId: actorId,
        note: combineTagAndNote(selectedTag?.label, cleanTask),
      });
    }
    if (result.incident) {
      const actorSync = await loadWebUntisActorSyncConfig(user.id, actorId);
      if (actorSync.autoSyncCards) {
        queueWebUntisClassregEvent({
          pupilId,
          classId,
          type: kind,
          note: isCooldown
            ? (combineTagAndNote(selectedTag?.label, cleanTask) ?? null)
            : combinedNote,
          occurredAt: occurrence?.occurredAt,
          teacherUserId: user.id,
          teacherId: actorId,
          teacherShort: actorSync.teacherShort,
          pupilName: pupil.fullName,
          allowServiceAccountFallback: true,
          sourceId: result.incident.id,
        });
      }
    }
    if (result.isEscalationTriggered) {
      queueTimeoutEscalationNotification({
        classId,
        pupilId,
        pupilName: pupil.fullName,
        teacherId: actorId,
        totalTimeouts: result.totalTimeouts,
        note: storedTask,
        occurredAt: occurrence?.occurredAt,
        retroactive: isRetroactive,
      });
    }
    broadcastToClass(classId, {
      type: 'TIMEOUT_ISSUED',
      incident: result.incident,
      redCard: null,
      cooldownCard: result.cooldownCard,
      kind,
      totalTimeouts: result.totalTimeouts,
      isEscalationTriggered: result.isEscalationTriggered,
    });
    broadcastToClass(LW_CLASS_ID, {
      type: 'TIMEOUT_ISSUED',
      incident: result.incident,
      redCard: null,
      cooldownCard: result.cooldownCard,
      kind,
      totalTimeouts: result.totalTimeouts,
      isEscalationTriggered: result.isEscalationTriggered,
    });

    const responseBody = {
      success: true,
      kind,
      retroactive: isRetroactive,
      incident: result.incident,
      redCard: null,
      cooldownCard: result.cooldownCard,
      totalTimeouts: result.totalTimeouts,
      isEscalationTriggered: result.isEscalationTriggered,
    };
    if (idempotencyKey) {
      await storeIdempotentResponse({
        userId: user.id,
        idempotencyKey,
        method: request.method,
        path: request.url,
        statusCode: 201,
        body: responseBody,
      });
    }

    return reply.status(201).send(responseBody);
  });

/**
* GET /api/timeouts/active — live LW list.
*
* The Lernwerkstatt is a room, not a class: pupils arrive there from whichever class
* the teacher who clicked was standing in. So school-wide visibility is granted by being
* on duty in the running period (`timetable_lessons`, class 999), not by teaching the
* offending class — see `lib/lw-duty.ts` for why the obvious alternative breaks the board.
* Every other teacher sees only their own classes, which is what `/history` already does.
*
* The scope is applied in SQL *before* `LIMIT`, never by filtering rows afterwards:
* filtering after the limit silently drops the caller's rows that fall outside the
* globally newest 100.
*/
fastify.get('/active', { preValidation: [fastify.authenticate] }, async (request, reply) => {
const user = requireAuth(request);
const scope = await timeoutVisibility(user);
if (scope.forbidden) {
return forbid(reply);
}
// A teacher who is not on duty and has no classes at all cannot be shown anything;
// answering without a query keeps "no access" indistinguishable from "nothing going on".
if (!scope.onDuty && scope.classIds?.length === 0) {
return reply.send([]);
}

const rows = await getPool().query(
`SELECT ti.id,
ti.pupil_id,
ti.class_id,
ti.sent_by_teacher_id,
ti.sent_at,
ti.expires_at,
ti.arrived_at,
ti.checked_in_by,
ti.task_assignment,
ti.tag_id,
bt.label AS tag_label,
ti.kind,
ti.status,
ti.red_card_id,
p.full_name AS pupil_name,
sc.name   AS class_name,
COALESCE(t.short_name, 'SL') AS sent_by_short,
COALESCE(t.full_name, 'Schulleitung') AS sent_by_name,
ct.short_name AS checked_in_by_short
FROM timeout_incidents ti
JOIN pupils p         ON p.id  = ti.pupil_id
JOIN school_classes sc ON sc.id = ti.class_id
LEFT JOIN teachers t  ON t.id  = ti.sent_by_teacher_id
LEFT JOIN teachers ct ON ct.id = ti.checked_in_by
LEFT JOIN behavior_tags bt ON bt.id = ti.tag_id
 WHERE ti.status = 'active'
 -- A bell release is bounded by expires_at. A Time-Out recorded outside the bell schedule
 -- has no expiry (manual release), and that state used to be unbounded: the pupil stayed
 -- on this board every following day. It is now current for the rest of its own calendar
 -- day only. this date_trunc call mirrors currentTimeOutCutoff() in
 -- lib/timeout-activity.ts, which the Alle-Klassen overview uses for the same decision.
 AND (ti.expires_at > NOW() OR (ti.expires_at IS NULL AND ti.sent_at >= date_trunc('day', NOW())))
 AND ($1::bool OR sc.id = ANY($2::int[]))
ORDER BY ti.sent_at DESC
LIMIT 100`,
[scope.onDuty, scope.classIds],
);
return reply.send(rows.rows);
});

/**
* POST /api/timeouts/:id/resolve — the duty teacher releases the pupil.
*
* Same rule as `GET /active`, deliberately: a supervisor who can see a pupil in the
* room must be able to release them. The previous check was `getClassAccess(...).canRecord`,
* which read as if any teacher could do this ("that is the LW duty roster") but in fact
* refused the on-duty supervisor for every class they do not teach — the duty board showed
* the pupil and then answered 403.
*/
  fastify.post(
    '/:id/resolve',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            resolutionNote: { type: 'string', nullable: true, maxLength: 2000 },
          },
        },
      },
    },
    async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    if (!parseUuidParam(id)) return badRequest(reply, 'Ungültige Time-Out-ID.');

    const idempotencyKey = extractIdempotencyKey(request);
    if (idempotencyKey) {
      const cached = await lookupIdempotentResponse(user.id, idempotencyKey);
      if (cached) {
        return reply.status(cached.statusCode).send(cached.body);
      }
    }

    const { resolutionNote } = (request.body ?? {}) as { resolutionNote?: string };
    const cleanNote = resolutionNote?.trim();
    if (cleanNote && cleanNote.length > 2000) return badRequest(reply, 'Der Hinweis ist zu lang.');

    const [existing] = await db.select().from(timeoutIncidents).where(eq(timeoutIncidents.id, id)).limit(1);
    if (!existing) return reply.status(404).send({ error: 'Time-Out Eintrag nicht gefunden' });

    // The issuing teacher may always release the pupil they sent. Without this, a
    // teacher using the school-wide "Alle Klassen" view could send a pupil to the
    // Lernwerkstatt from a class they do not teach and then be unable to undo it: the
    // duty/leadership rule below does not include them, so the undo toast would fail.
    const isIssuer =
      user.role !== 'pupil' &&
      hasPersistedTeacherActor(user.teacherId) &&
      existing.sentByTeacherId === user.teacherId;

    if (existing.status !== 'active') {
      if (idempotencyKey) {
        if (!isIssuer && !(await canActOnTimeout(user, existing.classId))) {
          return reply.status(403).send({
            error:
              'Sie sind für diese Klasse nicht zuständig und haben heute keine Lernwerkstatt-Aufsicht.',
          });
        }
        const replayBody = { success: true, incident: existing, idempotentReplay: true };
        await storeIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          statusCode: 200,
          body: replayBody,
        });
        return reply.send(replayBody);
      }
      return badRequest(reply, 'Dieser Time-Out ist bereits abgeschlossen.');
    }
    if (!isIssuer && !(await canActOnTimeout(user, existing.classId))) {
      return reply.status(403).send({
        error:
          'Sie sind für diese Klasse nicht zuständig und haben heute keine Lernwerkstatt-Aufsicht.',
      });
    }

    // Closing the pupil's time-out and recording who closed it are one write: a release
    // with no audit row would let a pupil appear in the room without a trace of who
    // ended it, and the audit row must not claim a release that rolled back.
    const resolved = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(timeoutIncidents)
        .set({
          status: 'resolved',
          resolvedAt: new Date(),
          resolvedBy: safeTeacherId(user.teacherId),
          resolutionNote:
            cleanNote ||
            (existing.kind === 'cooldown'
              ? 'Cool-Down beendet'
              : 'Arbeitsauftrag in Lernwerkstatt erledigt'),
        })
        .where(and(eq(timeoutIncidents.id, id), eq(timeoutIncidents.status, 'active')))
        .returning();

      if (!updated) return null;

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'TIMEOUT_RESOLVED',
        entity: 'timeout_incident',
        entityId: id,
        payload: { pupilId: existing.pupilId, classId: existing.classId, releasedByIssuer: isIssuer },
      });

      return updated;
    });

    if (!resolved) return badRequest(reply, 'Dieser Time-Out wurde soeben abgeschlossen.');

    const meta = await loadTimeoutBroadcastMeta(resolved, safeTeacherId(user.teacherId));
    const event = { type: 'TIMEOUT_RESOLVED' as const, incident: resolved, ...meta };
    broadcastToClass(existing.classId, event);
    broadcastToClass(LW_CLASS_ID, event);

    const responseBody = { success: true, incident: resolved };
    if (idempotencyKey) {
      await storeIdempotentResponse({
        userId: user.id,
        idempotencyKey,
        method: request.method,
        path: request.url,
        statusCode: 200,
        body: responseBody,
      });
    }

    return reply.send(responseBody);
  });

  /**
   * POST /api/timeouts/:id/check-in — confirm that a referred pupil arrived in the Lernwerkstatt.
   *
   * Uses the same authorization rules as `/:id/resolve` (issuing teacher or `canActOnTimeout`).
   */
  fastify.post(
    '/:id/check-in',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { id } = request.params as { id: string };
      if (!parseUuidParam(id)) return badRequest(reply, 'Ungültige Time-Out-ID.');

      const [existing] = await db
        .select()
        .from(timeoutIncidents)
        .where(eq(timeoutIncidents.id, id))
        .limit(1);
      if (!existing) return reply.status(404).send({ error: 'Time-Out Eintrag nicht gefunden' });
      if (existing.status !== 'active') {
        return badRequest(reply, 'Dieser Time-Out ist bereits abgeschlossen.');
      }

      const isIssuer =
        hasPersistedTeacherActor(user.teacherId) && existing.sentByTeacherId === user.teacherId;
      if (!isIssuer && !(await canActOnTimeout(user, existing.classId))) {
        return reply.status(403).send({
          error:
            'Sie sind für diese Klasse nicht zuständig und haben heute keine Lernwerkstatt-Aufsicht.',
        });
      }

      if (existing.arrivedAt) {
        return reply.send({ success: true, incident: existing });
      }

      const checkedIn = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(timeoutIncidents)
          .set({
            arrivedAt: new Date(),
            checkedInBy: safeTeacherId(user.teacherId),
          })
          .where(
            and(
              eq(timeoutIncidents.id, id),
              eq(timeoutIncidents.status, 'active'),
              sql`${timeoutIncidents.arrivedAt} IS NULL`,
            ),
          )
          .returning();

        if (!updated) return null;

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'TIMEOUT_CHECKED_IN',
          entity: 'timeout_incident',
          entityId: id,
          payload: {
            pupilId: existing.pupilId,
            classId: existing.classId,
            checkedInByIssuer: isIssuer,
          },
        });

        return updated;
      });

      if (!checkedIn) {
        const [current] = await db
          .select()
          .from(timeoutIncidents)
          .where(eq(timeoutIncidents.id, id))
          .limit(1);
        if (current && current.status === 'active' && current.arrivedAt) {
          return reply.send({ success: true, incident: current });
        }
        return badRequest(reply, 'Dieser Time-Out wurde soeben abgeschlossen.');
      }

      const meta = await loadTimeoutBroadcastMeta(checkedIn, safeTeacherId(user.teacherId));
      const event = { type: 'TIMEOUT_CHECKED_IN' as const, incident: checkedIn, ...meta };
      broadcastToClass(existing.classId, event);
      broadcastToClass(LW_CLASS_ID, event);

      return reply.send({ success: true, incident: checkedIn });
    },
  );

  /**
   * POST /api/timeouts/:id/no-show — mark an active referral as not arrived in the Lernwerkstatt.
   *
   * Uses the same authorization rules as `/:id/resolve` (issuing teacher or `canActOnTimeout`).
   */
  fastify.post(
    '/:id/no-show',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            resolutionNote: { type: 'string', nullable: true, maxLength: 2000 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { id } = request.params as { id: string };
      if (!parseUuidParam(id)) return badRequest(reply, 'Ungültige Time-Out-ID.');

      const { resolutionNote } = (request.body ?? {}) as { resolutionNote?: string | null };
      const cleanNote = resolutionNote?.trim();
      if (cleanNote && cleanNote.length > 2000) return badRequest(reply, 'Der Hinweis ist zu lang.');

      const [existing] = await db
        .select()
        .from(timeoutIncidents)
        .where(eq(timeoutIncidents.id, id))
        .limit(1);
      if (!existing) return reply.status(404).send({ error: 'Time-Out Eintrag nicht gefunden' });
      if (existing.status !== 'active') {
        return badRequest(reply, 'Dieser Time-Out ist bereits abgeschlossen.');
      }

      const isIssuer =
        hasPersistedTeacherActor(user.teacherId) && existing.sentByTeacherId === user.teacherId;
      if (!isIssuer && !(await canActOnTimeout(user, existing.classId))) {
        return reply.status(403).send({
          error:
            'Sie sind für diese Klasse nicht zuständig und haben heute keine Lernwerkstatt-Aufsicht.',
        });
      }

      const noShow = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(timeoutIncidents)
          .set({
            status: 'no_show',
            resolvedAt: new Date(),
            resolvedBy: safeTeacherId(user.teacherId),
            resolutionNote: cleanNote || 'Nicht in der Lernwerkstatt erschienen',
          })
          .where(and(eq(timeoutIncidents.id, id), eq(timeoutIncidents.status, 'active')))
          .returning();

        if (!updated) return null;

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'TIMEOUT_NO_SHOW',
          entity: 'timeout_incident',
          entityId: id,
          payload: {
            pupilId: existing.pupilId,
            classId: existing.classId,
            markedByIssuer: isIssuer,
          },
        });

        return updated;
      });

      if (!noShow) return badRequest(reply, 'Dieser Time-Out wurde soeben abgeschlossen.');

      const meta = await loadTimeoutBroadcastMeta(noShow, safeTeacherId(user.teacherId));
      const event = { type: 'TIMEOUT_NO_SHOW' as const, incident: noShow, ...meta };
      broadcastToClass(existing.classId, event);
      broadcastToClass(LW_CLASS_ID, event);

      return reply.send({ success: true, incident: noShow });
    },
  );

  /**
   * DELETE /api/timeouts/:id — remove a mistaken Time-Out entry (e.g. entered twice).
   *
   * Allowed for the issuing teacher, school leadership and admins; active and already
   * resolved entries can both be removed. The full row is preserved in the audit log
   * (TIMEOUT_DELETED) inside the same transaction as the delete, so the official record
   * keeps a trace while counters, statistics and Mahnstufen stop counting the entry.
   */
  fastify.delete('/:id', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    if (!parseUuidParam(id)) return badRequest(reply, 'Ungültige Time-Out-ID.');

    const idempotencyKey = extractIdempotencyKey(request);
    if (idempotencyKey) {
      const cached = await lookupIdempotentResponse(user.id, idempotencyKey);
      if (cached) {
        return reply.status(cached.statusCode).send(cached.body);
      }
    }

    const [existing] = await db
      .select()
      .from(timeoutIncidents)
      .where(eq(timeoutIncidents.id, id))
      .limit(1);
    if (!existing) {
      if (idempotencyKey && user.role !== 'pupil') {
        const [deletedAudit] = await db
          .select({ actorId: auditLogs.actorId })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.entity, 'timeout_incident'),
              eq(auditLogs.entityId, id),
              eq(auditLogs.action, 'TIMEOUT_DELETED'),
            ),
          )
          .limit(1);
        if (deletedAudit) {
          const isLeadership =
            user.role === 'admin' || isHeadmasterUser(user) || (await isSchoolLeader(user));
          const isOriginalActor =
            hasPersistedTeacherActor(user.teacherId) && deletedAudit.actorId === user.teacherId;
          if (isLeadership || isOriginalActor) {
            const replayBody = { success: true, id, idempotentReplay: true };
            await storeIdempotentResponse({
              userId: user.id,
              idempotencyKey,
              method: request.method,
              path: request.url,
              statusCode: 200,
              body: replayBody,
            });
            return reply.send(replayBody);
          }
        }
      }
      return reply.status(404).send({ error: 'Time-Out Eintrag nicht gefunden' });
    }

    const isIssuer =
      user.role !== 'pupil' &&
      hasPersistedTeacherActor(user.teacherId) &&
      existing.sentByTeacherId === user.teacherId;
    const isLeadership =
      user.role === 'admin' || isHeadmasterUser(user) || (await isSchoolLeader(user));
    if (!isIssuer && !isLeadership) {
      return reply.status(403).send({
        error:
          'Nur die ausstellende Lehrkraft, die Schulleitung oder die Administration darf Time-Outs löschen.',
      });
    }

    // The incident row alone is not trusted: it must still match a real pupil of its class.
    // Delete is a correction path, so it stays available for archived pupils.
    const pupil = await findPupilInClass(existing.pupilId, existing.classId, { allowArchived: true });
    if (!pupil) return reply.status(404).send({ error: 'Schüler nicht in dieser Klasse gefunden' });

    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(timeoutIncidents)
        .where(eq(timeoutIncidents.id, id))
        .returning();
      if (!row) return null;

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'TIMEOUT_DELETED',
        entity: 'timeout_incident',
        entityId: id,
        payload: {
          deletedByIssuer: isIssuer,
          incident: {
            id: row.id,
            pupilId: row.pupilId,
            classId: row.classId,
            kind: row.kind,
            status: row.status,
            sentByTeacherId: row.sentByTeacherId,
            sentAt: row.sentAt,
            recordedAt: row.recordedAt,
            retroactive: row.retroactive,
            taskAssignment: row.taskAssignment,
            resolvedAt: row.resolvedAt,
            resolutionNote: row.resolutionNote,
          },
        },
      });

      return row;
    });

    if (!deleted) return badRequest(reply, 'Der Time-Out wurde soeben gelöscht.');

    const event = {
      type: 'TIMEOUT_DELETED',
      incidentId: id,
      pupilId: existing.pupilId,
      classId: existing.classId,
      kind: existing.kind,
    };
    broadcastToClass(existing.classId, event);
    broadcastToClass(LW_CLASS_ID, event);

    await reconcileWebUntisClassregDeletion(
      {
        pupilId: existing.pupilId,
        classId: existing.classId,
        type: existing.kind === 'cooldown' ? 'cooldown' : 'timeout',
        note: existing.taskAssignment,
        occurredAt: existing.sentAt,
        teacherUserId: user.id,
        teacherId: user.teacherId ?? null,
        ...(pupil.fullName ? { pupilName: pupil.fullName } : {}),
        allowServiceAccountFallback: true,
        sourceId: existing.id,
      },
      existing.kind === 'cooldown' ? { onlyIfUpsertExists: true } : undefined,
    );

    const responseBody = { success: true, id };
    if (idempotencyKey) {
      await storeIdempotentResponse({
        userId: user.id,
        idempotencyKey,
        method: request.method,
        path: request.url,
        statusCode: 200,
        body: responseBody,
      });
    }

    return reply.send(responseBody);
  });

  const HISTORY_CSV_EXPORT_MAX_ROWS = 10_000;
  const HISTORY_CSV_HEADER = [
    'Schüler*in',
    'Klasse',
    'Art',
    'Status',
    'Verhaltenstag',
    'Gesendet am',
    'Gesendet von',
    'Arbeitsauftrag / Notiz',
    'Erledigt am',
    'Erledigt von',
    'Rückmeldung',
  ] as const;

  const TIMEOUT_HISTORY_SELECT_COLUMNS = `ti.id,
              ti.pupil_id,
              ti.class_id,
              ti.sent_by_teacher_id,
              ti.sent_at,
              ti.recorded_at,
              ti.retroactive,
              ti.task_assignment,
              ti.tag_id,
              bt.label AS tag_label,
              ti.kind,
              ti.status,
              ti.arrived_at,
              ti.checked_in_by,
              ti.resolved_at,
              ti.resolved_by,
              ti.resolution_note,
              p.full_name AS pupil_name,
              sc.name   AS class_name,
              COALESCE(t.short_name, 'SL')  AS sent_by_short,
              ct.short_name AS checked_in_by_short,
              rt.short_name AS resolved_by_short`;

  const TIMEOUT_HISTORY_FROM_CLAUSE = `FROM timeout_incidents ti
         JOIN pupils p          ON p.id  = ti.pupil_id
         JOIN school_classes sc ON sc.id = ti.class_id
         LEFT JOIN teachers t  ON t.id  = ti.sent_by_teacher_id
         LEFT JOIN teachers ct ON ct.id = ti.checked_in_by
         LEFT JOIN teachers rt ON rt.id = ti.resolved_by
         LEFT JOIN behavior_tags bt ON bt.id = ti.tag_id`;

  const readOptionalString = (raw: unknown): string | undefined => {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };

  const parseBoundaryTimestamp = (raw: string, bound: 'from' | 'to'): string | null => {
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const month = Number(dateOnlyMatch[2]);
      const day = Number(dateOnlyMatch[3]);
      const check = new Date(Date.UTC(year, month - 1, day));
      if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day
      ) {
        return null;
      }
      return bound === 'from' ? `${raw}T00:00:00.000Z` : `${raw}T23:59:59.999Z`;
    }
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) return null;
    return new Date(parsed).toISOString();
  };

  interface ParsedTimeoutHistoryFilters {
    q?: string;
    classId: number | null;
    kind: 'timeout' | 'cooldown' | null;
    fromIso: string | null;
    toIso: string | null;
  }

  const parseTimeoutHistoryFilters = (
    query: Record<string, unknown>,
  ): { ok: true; filters: ParsedTimeoutHistoryFilters } | { ok: false; error: string } => {
    const q = readOptionalString(query.q);
    if (q && q.length > 200) return { ok: false, error: 'Der Suchbegriff ist zu lang.' };

    const rawClassId = readOptionalString(query.classId);
    let parsedClassId: number | null = null;
    if (rawClassId !== undefined) {
      parsedClassId = parseIdParam(rawClassId, 'classId');
      if (!parsedClassId) return { ok: false, error: 'Ungültige Klassen-ID.' };
    }

    const rawKind = readOptionalString(query.kind);
    let kind: 'timeout' | 'cooldown' | null = null;
    if (rawKind !== undefined) {
      if (rawKind !== 'timeout' && rawKind !== 'cooldown') {
        return { ok: false, error: 'Ungültige Art. Erlaubt sind "timeout" oder "cooldown".' };
      }
      kind = rawKind;
    }

    const rawFrom = readOptionalString(query.from);
    const rawTo = readOptionalString(query.to);
    let fromIso: string | null = null;
    let toIso: string | null = null;
    if (rawFrom !== undefined) {
      fromIso = parseBoundaryTimestamp(rawFrom, 'from');
      if (!fromIso) return { ok: false, error: 'Ungültiges Startdatum (from).' };
    }
    if (rawTo !== undefined) {
      toIso = parseBoundaryTimestamp(rawTo, 'to');
      if (!toIso) return { ok: false, error: 'Ungültiges Enddatum (to).' };
    }
    if (fromIso && toIso && Date.parse(fromIso) > Date.parse(toIso)) {
      return { ok: false, error: 'Das Startdatum darf nicht nach dem Enddatum liegen.' };
    }

    return { ok: true, filters: { q, classId: parsedClassId, kind, fromIso, toIso } };
  };

  const buildTimeoutHistoryWhere = (
    scope: { onDuty: boolean; classIds: number[] | null },
    filters: ParsedTimeoutHistoryFilters,
  ): { whereSql: string; params: unknown[] } => {
    const params: unknown[] = [scope.onDuty, scope.classIds];
    const whereClauses: string[] = ['($1::bool OR sc.id = ANY($2::int[]))'];

    if (!filters.fromIso && !filters.toIso) {
      whereClauses.push(
        "(ti.sent_at >= NOW() - INTERVAL '48 hours' OR (ti.retroactive = true AND ti.recorded_at >= NOW() - INTERVAL '48 hours'))",
      );
    } else {
      if (filters.fromIso) {
        params.push(filters.fromIso);
        const idx = params.length;
        whereClauses.push(
          `(ti.sent_at >= $${idx}::timestamptz OR (ti.retroactive = true AND ti.recorded_at >= $${idx}::timestamptz))`,
        );
      }
      if (filters.toIso) {
        params.push(filters.toIso);
        const idx = params.length;
        whereClauses.push(
          `(ti.sent_at <= $${idx}::timestamptz OR (ti.retroactive = true AND ti.recorded_at <= $${idx}::timestamptz))`,
        );
      }
    }

    if (filters.q) {
      const escaped = filters.q.replace(/[\\%_]/g, '\\$&');
      params.push(`%${escaped}%`);
      whereClauses.push(`p.full_name ILIKE $${params.length} ESCAPE '\\'`);
    }

    if (filters.classId !== null) {
      params.push(filters.classId);
      whereClauses.push(`sc.id = $${params.length}`);
    }

    if (filters.kind !== null) {
      params.push(filters.kind);
      whereClauses.push(`ti.kind = $${params.length}`);
    }

    return {
      whereSql: whereClauses.join('\n          AND '),
      params,
    };
  };

  const formatHistoryTimestampDeAt = (raw: unknown): string => {
    if (!raw) return '';
    const date = raw instanceof Date ? raw : new Date(String(raw));
    if (Number.isNaN(date.getTime())) return '';
    const datePart = date.toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
    const timePart = date.toLocaleTimeString('de-AT', {
      timeZone: 'Europe/Vienna',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} ${timePart}`;
  };

  const formatTimeoutStatusDe = (status: unknown): string => {
    if (status === 'resolved') return 'Erledigt';
    if (status === 'no_show') return 'Nicht erschienen';
    return 'Aktiv';
  };

  const toViennaIsoDate = (date: Date): string => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${year}-${month}-${day}`;
  };

  /** GET /api/timeouts/history — recent or filtered timeouts, scoped by LW duty or the caller's classes. */
  fastify.get('/history', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    const scope = await timeoutVisibility(user);
    if (scope.forbidden) {
      return forbid(reply);
    }

    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawIncludeMeta = readOptionalString(query.includeMeta);
    const includeMeta = rawIncludeMeta === '1' || rawIncludeMeta === 'true';

    const rawLimit = readOptionalString(query.limit);
    let limit = 50;
    if (rawLimit !== undefined) {
      if (!/^\d+$/.test(rawLimit)) return badRequest(reply, 'Ungültiges Limit.');
      const parsed = Number.parseInt(rawLimit, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return badRequest(reply, 'Ungültiges Limit.');
      }
      limit = Math.min(parsed, 200);
    }

    const rawOffset = readOptionalString(query.offset);
    let offset = 0;
    if (rawOffset !== undefined) {
      if (!/^\d+$/.test(rawOffset)) return badRequest(reply, 'Ungültiger Offset.');
      const parsed = Number.parseInt(rawOffset, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_POSTGRES_INTEGER) {
        return badRequest(reply, 'Ungültiger Offset.');
      }
      offset = parsed;
    }

    if (!scope.onDuty && scope.classIds?.length === 0) {
      if (includeMeta) {
        return reply.send({ items: [], total: 0, hasMore: false, limit, offset });
      }
      return reply.send([]);
    }

    const parsedFilters = parseTimeoutHistoryFilters(query);
    if (!parsedFilters.ok) {
      return badRequest(reply, parsedFilters.error);
    }

    const { whereSql, params: filterParams } = buildTimeoutHistoryWhere(scope, parsedFilters.filters);
    const params = [...filterParams, limit, offset];
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const selectClause = includeMeta
      ? `${TIMEOUT_HISTORY_SELECT_COLUMNS},
              COUNT(*) OVER()::int AS total_count`
      : TIMEOUT_HISTORY_SELECT_COLUMNS;

    const rows = await getPool().query(
      `SELECT ${selectClause}
         ${TIMEOUT_HISTORY_FROM_CLAUSE}
        WHERE ${whereSql}
        ORDER BY ti.recorded_at DESC, ti.sent_at DESC
        LIMIT $${limitIdx}
        OFFSET $${offsetIdx}`,
      params,
    );

    if (!includeMeta) {
      return reply.send(rows.rows);
    }

    let total = 0;
    const items = rows.rows.map((row: Record<string, unknown>) => {
      const { total_count, ...rest } = row;
      if (total_count !== undefined && total_count !== null) {
        total = Number(total_count);
      }
      return rest;
    });

    if (items.length === 0 && offset > 0) {
      const countResult = await getPool().query(
        `SELECT COUNT(*)::int AS total_count
           ${TIMEOUT_HISTORY_FROM_CLAUSE}
          WHERE ${whereSql}`,
        filterParams,
      );
      total = Number(countResult.rows[0]?.total_count ?? 0);
    }

    return reply.send({
      items,
      total,
      hasMore: offset + items.length < total,
      limit,
      offset,
    });
  });

  /**
   * GET /api/timeouts/history/export.csv — full-range UTF-8 BOM CSV export of matching
   * Lernwerkstatt history rows, enforcing identical `timeoutVisibility` scoping and
   * formula-injection neutralization, bounded at HISTORY_CSV_EXPORT_MAX_ROWS (10,000) rows.
   */
  fastify.get(
    '/history/export.csv',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
      const user = requireAuth(request);
      const scope = await timeoutVisibility(user);
      if (scope.forbidden) {
        return forbid(reply);
      }

      const query = (request.query ?? {}) as Record<string, unknown>;
      const parsedFilters = parseTimeoutHistoryFilters(query);
      if (!parsedFilters.ok) {
        return badRequest(reply, parsedFilters.error);
      }

      const filename = `lernwerkstatt_verlauf_${toViennaIsoDate(new Date())}.csv`;
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${filename}"`);
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');

      if (!scope.onDuty && scope.classIds?.length === 0) {
        return reply.send(buildUtf8Csv([HISTORY_CSV_HEADER]));
      }

      const { whereSql, params: filterParams } = buildTimeoutHistoryWhere(scope, parsedFilters.filters);
      const params = [...filterParams, HISTORY_CSV_EXPORT_MAX_ROWS];
      const limitIdx = params.length;

      const rows = await getPool().query(
        `SELECT ${TIMEOUT_HISTORY_SELECT_COLUMNS}
           ${TIMEOUT_HISTORY_FROM_CLAUSE}
          WHERE ${whereSql}
          ORDER BY ti.recorded_at DESC, ti.sent_at DESC
          LIMIT $${limitIdx}`,
        params,
      );

      const csvRows = rows.rows.map((h: Record<string, unknown>) => [
        String(h.pupil_name ?? ''),
        String(h.class_name ?? ''),
        h.kind === 'cooldown' ? 'Cool-Down' : 'Time-Out',
        formatTimeoutStatusDe(h.status),
        h.tag_label ? String(h.tag_label) : '',
        formatHistoryTimestampDeAt(h.sent_at),
        String(h.sent_by_short ?? ''),
        String(h.task_assignment ?? ''),
        formatHistoryTimestampDeAt(h.resolved_at),
        h.resolved_by_short ? String(h.resolved_by_short) : '',
        h.resolution_note ? String(h.resolution_note) : '',
      ]);

      return reply.send(buildUtf8Csv([HISTORY_CSV_HEADER, ...csvRows]));
    },
  );

  /**
   * GET /api/timeouts/class/:classId — all timeouts & cooldowns for a class.
   *
   * Scoped to teachers who have read access to the class.
   */
  fastify.get('/class/:classId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    const { classId } = request.params as { classId: string };
    const cid = parseIdParam(classId, 'classId');
    if (!cid) return badRequest(reply, 'Ungültige Klassen-ID.');

    const access = await getClassAccess(user, cid);
    if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });
    if (!access.canRead) return forbid(reply);

    const rows = await getPool().query(
      `SELECT ti.id,
              ti.pupil_id,
              ti.class_id,
              ti.sent_by_teacher_id,
              ti.sent_at,
              ti.recorded_at,
              ti.retroactive,
              ti.task_assignment,
              ti.tag_id,
              bt.label AS tag_label,
              ti.kind,
              ti.status,
              ti.arrived_at,
              ti.checked_in_by,
              ti.resolved_at,
              ti.resolved_by,
              ti.resolution_note,
              t.short_name AS sent_by_short,
              ct.short_name AS checked_in_by_short,
              rt.short_name AS resolved_by_short
         FROM timeout_incidents ti
         LEFT JOIN teachers t ON t.id = ti.sent_by_teacher_id
         LEFT JOIN teachers ct ON ct.id = ti.checked_in_by
         LEFT JOIN teachers rt ON rt.id = ti.resolved_by
         LEFT JOIN behavior_tags bt ON bt.id = ti.tag_id
        WHERE ti.class_id = $1
        ORDER BY ti.sent_at DESC
        LIMIT 1000`,
      [cid],
    );
    return reply.send(rows.rows);
  });

  /**
   * GET /api/timeouts/escalations — pupils at 3, 6, 9, ... timeouts.
   *
   * Restricted to school leadership: this is the pupil-consequence view that drives
   * parent contact. It was previously readable by every teacher.
   */
  fastify.get('/escalations', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);

    if (!(await isSchoolLeader(user))) {
      return reply.status(403).send({ error: 'Nur die Schulleitung darf die Eskalationsübersicht einsehen.' });
    }

    // The escalation is a property of the PUPIL, not of one class.
    //
    // `POST /api/timeouts` counts every Time-Out a pupil has, across all classes, and fires
    // the 3/6/9 mail from that total; `timeout_escalations` is unique on
    // (pupil_id, milestone_count) and `/acknowledge` validates against the same pupil-wide
    // count. Only this overview grouped by class, so a pupil with 2 Time-Outs in 2A and 1
    // in 2B received the milestone-3 mail while the dashboard showed nothing pending in
    // either class - and once both classes individually reached 3, the same pupil produced
    // two "pending" rows for one milestone that share a single acknowledge key.
    //
    // The class shown is the pupil's CURRENT class (`pupils.class_id`), which is where the
    // follow-up happens after a move; the count is deliberately school-wide.
    const candidates = await getPool().query(
      `SELECT p.id AS pupil_id,
              p.full_name AS pupil_name,
              sc.id AS class_id,
              sc.name AS class_name,
              COUNT(ti.id)::int AS total_timeouts,
              MAX(ti.sent_at) AS last_timeout_at
         FROM timeout_incidents ti
         JOIN pupils p          ON p.id  = ti.pupil_id
         JOIN school_classes sc ON sc.id = p.class_id
        WHERE ti.kind = 'timeout'
        GROUP BY p.id, p.full_name, sc.id, sc.name
       HAVING COUNT(ti.id) >= $1
        ORDER BY total_timeouts DESC, p.full_name ASC`,
      [config.escalationStep],
    );

    const candidatePupilIds = candidates.rows.map((candidate) => candidate.pupil_id);

    // Bounded to the candidates. These two reads used to load the entire incident and
    // escalation history for the school and filter it in Node for every candidate.
    const reopenedTeacher = alias(teachers, 'reopened_by_teacher');
    const allEscalations = candidatePupilIds.length === 0
      ? []
      : await db
          .select({
            id: timeoutEscalations.id,
            pupilId: timeoutEscalations.pupilId,
            milestoneCount: timeoutEscalations.milestoneCount,
            handledBy: timeoutEscalations.handledBy,
            handledAt: timeoutEscalations.handledAt,
            handledByShort: teachers.shortName,
            handledByName: teachers.fullName,
            notes: timeoutEscalations.notes,
            status: timeoutEscalations.status,
            parentContactedAt: timeoutEscalations.parentContactedAt,
            contactChannel: timeoutEscalations.contactChannel,
            contactAttempts: timeoutEscalations.contactAttempts,
            scheduledFor: timeoutEscalations.scheduledFor,
            completedAt: timeoutEscalations.completedAt,
            reopenedAt: timeoutEscalations.reopenedAt,
            reopenedBy: timeoutEscalations.reopenedBy,
            reopenedByShort: reopenedTeacher.shortName,
            reopenReason: timeoutEscalations.reopenReason,
            updatedAt: timeoutEscalations.updatedAt,
          })
          .from(timeoutEscalations)
          .leftJoin(teachers, eq(teachers.id, timeoutEscalations.handledBy))
          .leftJoin(reopenedTeacher, eq(reopenedTeacher.id, timeoutEscalations.reopenedBy))
          .where(inArray(timeoutEscalations.pupilId, candidatePupilIds));

    // Only disciplinary Time-Outs belong in the history a milestone is about; a Cool-Down
    // is deliberately consequence-free and must not appear as one of the "3".
    const allTimeouts = candidatePupilIds.length === 0
      ? []
      : await db
          .select({
            id: timeoutIncidents.id,
            pupilId: timeoutIncidents.pupilId,
            sentAt: timeoutIncidents.sentAt,
            taskAssignment: timeoutIncidents.taskAssignment,
            status: timeoutIncidents.status,
            resolvedAt: timeoutIncidents.resolvedAt,
            sentByShort: teachers.shortName,
          })
          .from(timeoutIncidents)
          .leftJoin(teachers, eq(teachers.id, timeoutIncidents.sentByTeacherId))
          .where(
            and(
              inArray(timeoutIncidents.pupilId, candidatePupilIds),
              eq(timeoutIncidents.kind, 'timeout'),
            ),
          )
          .orderBy(desc(timeoutIncidents.sentAt));

    const pendingEscalations: unknown[] = [];
    const handledEscalations: unknown[] = [];

    for (const cand of candidates.rows) {
      const pupilEscalations = allEscalations.filter((e) => e.pupilId === cand.pupil_id);
      const pupilTimeouts = allTimeouts
        .filter((t) => t.pupilId === cand.pupil_id)
        .map((t) => ({
          id: t.id,
          pupilId: t.pupilId,
          sentAt: toIsoOrNull(t.sentAt) ?? '',
          taskAssignment: t.taskAssignment,
          status: t.status,
          resolvedAt: toIsoOrNull(t.resolvedAt),
          sentByShort: t.sentByShort ?? null,
        }));
      const total = cand.total_timeouts;

      for (let m = config.escalationStep; m <= total; m += config.escalationStep) {
        const record = pupilEscalations.find((e) => e.milestoneCount === m);
        const status: EscalationStatus = record?.status ?? (record ? 'completed' : 'open');
        const completedAt = record?.completedAt ?? (status === 'completed' ? record?.handledAt ?? null : null);

        const item = {
          id: record?.id ?? null,
          pupilId: cand.pupil_id,
          pupilName: cand.pupil_name,
          classId: cand.class_id,
          className: cand.class_name,
          milestoneCount: m,
          totalTimeouts: total,
          status,
          handledAt: toIsoOrNull(record?.handledAt),
          handledByShort: record?.handledByShort ?? null,
          handledByName: record?.handledByName ?? null,
          notes: record?.notes ?? null,
          parentContactedAt: toIsoOrNull(record?.parentContactedAt),
          contactChannel: record?.contactChannel ?? null,
          contactAttempts: record?.contactAttempts ?? 0,
          scheduledFor: toIsoOrNull(record?.scheduledFor),
          completedAt: toIsoOrNull(completedAt),
          reopenedAt: toIsoOrNull(record?.reopenedAt),
          reopenedBy: record?.reopenedBy ?? null,
          reopenedByShort: record?.reopenedByShort ?? null,
          reopenReason: record?.reopenReason ?? null,
          updatedAt: toIsoOrNull(record?.updatedAt),
          timeoutsHistory: pupilTimeouts,
        };

        if (status === 'completed') {
          handledEscalations.push(item);
        } else {
          pendingEscalations.push(item);
        }
      }
    }

    return reply.send({
      pendingEscalations,
      handledEscalations,
      totalPendingCount: pendingEscalations.length,
    });
  });

  /**
   * POST /api/timeouts/escalations/acknowledge — school leadership marks a milestone
   * as completed in one step (backward-compatible endpoint).
   */
  fastify.post(
    '/escalations/acknowledge',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['pupilId', 'milestoneCount'],
          additionalProperties: false,
          properties: {
            pupilId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            milestoneCount: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER, multipleOf: config.escalationStep },
            notes: { type: 'string', nullable: true, maxLength: 2000 },
            contactChannel: { enum: ['phone', 'email', 'in_person', 'other', null] },
            scheduledFor: { type: 'string', nullable: true, maxLength: 64 },
            parentContactedAt: { type: 'string', nullable: true, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { pupilId, milestoneCount, notes, contactChannel, scheduledFor, parentContactedAt } = (request.body ?? {}) as {
        pupilId?: number;
        milestoneCount?: number;
        notes?: string | null;
        contactChannel?: ContactChannel | null;
        scheduledFor?: string | null;
        parentContactedAt?: string | null;
      };

      if (!pupilId || milestoneCount === undefined || milestoneCount === null) {
        return badRequest(reply, 'PupilId und Meilenstein (3, 6, 9...) sind erforderlich.');
      }
      if (
        typeof milestoneCount !== 'number' ||
        !Number.isSafeInteger(milestoneCount) ||
        milestoneCount <= 0 ||
        milestoneCount % config.escalationStep !== 0
      ) {
        return badRequest(reply, `Der Meilenstein muss eine positive Zahl und ein Vielfaches von ${config.escalationStep} sein.`);
      }

      if (!(await isSchoolLeader(user))) {
        return reply.status(403).send({
          error: 'Nur die Schulleitung (SLC, MED) kann Elternverständigung & Nachholtermin bestätigen.',
        });
      }

      const pupil = await getPupil(pupilId);
      if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

      const cleanNotes = notes?.trim();
      if (cleanNotes && cleanNotes.length > 2000) return badRequest(reply, 'Der Hinweis ist zu lang.');

      const parsedScheduled = parseOptionalIsoDate(scheduledFor);
      if (parsedScheduled.provided && parsedScheduled.invalid) {
        return badRequest(reply, 'Ungültiges Datum für den Nachholtermin.');
      }
      const parsedContacted = parseOptionalIsoDate(parentContactedAt);
      if (parsedContacted.provided && parsedContacted.invalid) {
        return badRequest(reply, 'Ungültiges Datum für den Elternkontakt.');
      }

      // A leader must not be able to record a parent-contact milestone the pupil
      // never reached (for example 999). Count only disciplinary Time-Outs (not Cool-Downs).
      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(timeoutIncidents)
        .where(and(
          eq(timeoutIncidents.pupilId, pupilId),
          eq(timeoutIncidents.kind, 'timeout'),
        ));
      const totalTimeouts = countRow?.count ?? 0;
      if (milestoneCount > totalTimeouts) {
        return badRequest(
          reply,
          `Meilenstein ${milestoneCount} wurde noch nicht erreicht (${totalTimeouts} Time-Outs).`,
        );
      }

      // `handled_by` is a NOT NULL foreign key. An administrator without a linked teacher
      // record (the old code wrote `?? 0`) would otherwise record the acknowledgement as
      // handled by a phantom row, which is indistinguishable from a real teacher.
      const actorId = user.teacherId;
      if (!hasPersistedTeacherActor(actorId)) {
        return reply.status(503).send({
          error:
            'Das Bestätigen einer Eskalation ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
          code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
        });
      }

      const now = new Date();

      // Parent contact and its audit row commit together: this is the record that the
      // school informed the parents, and it must not exist without the acknowledgement.
      const escalation = await db.transaction(async (tx) => {
        // The unique index on (pupil_id, milestone_count) makes this idempotent.
        const [acknowledged] = await tx
          .insert(timeoutEscalations)
          .values({
            pupilId,
            milestoneCount,
            handledBy: actorId,
            handledAt: now,
            status: 'completed',
            completedAt: now,
            updatedAt: now,
            contactChannel: contactChannel ?? null,
            parentContactedAt: parsedContacted.provided ? parsedContacted.value : now,
            contactAttempts: 1,
            scheduledFor: parsedScheduled.provided ? parsedScheduled.value : null,
            notes: cleanNotes || 'Eltern verständigt & Nachholtermin am Nachmittag vereinbart',
          })
          .onConflictDoUpdate({
            target: [timeoutEscalations.pupilId, timeoutEscalations.milestoneCount],
            set: {
              handledBy: actorId,
              handledAt: now,
              status: 'completed',
              completedAt: now,
              updatedAt: now,
              ...(contactChannel !== undefined ? { contactChannel } : {}),
              ...(parsedContacted.provided ? { parentContactedAt: parsedContacted.value } : {}),
              ...(parsedScheduled.provided ? { scheduledFor: parsedScheduled.value } : {}),
              // Omitting notes on a repeat acknowledgement must not erase the
              // parent-contact record that was already stored.
              ...(cleanNotes ? { notes: cleanNotes } : {}),
            },
          })
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'TIMEOUT_ESCALATION_RESOLVED',
          entity: 'pupil',
          entityId: String(pupilId),
          payload: {
            milestoneCount,
            status: 'completed',
            contactChannel: acknowledged.contactChannel ?? null,
            scheduledFor: acknowledged.scheduledFor ?? null,
            notes: acknowledged.notes,
          },
        });

        return acknowledged;
      });

      const broadcastPayload = {
        type: 'TIMEOUT_ESCALATION_UPDATED' as const,
        classId: pupil.classId,
        pupilId,
        milestoneCount,
        status: escalation.status ?? 'completed',
        escalation,
      };
      if (pupil.classId) {
        broadcastToClass(pupil.classId, broadcastPayload);
      }
      broadcastToClass(LW_CLASS_ID, broadcastPayload);

      if (pupil.classId) {
        queueTimeoutEscalationUpdateNotification({
          action: 'completed',
          classId: pupil.classId,
          pupilId,
          pupilName: pupil.fullName ?? `Schüler #${pupilId}`,
          milestoneCount,
          teacherId: actorId,
          contactChannel: escalation.contactChannel ?? null,
          scheduledFor: escalation.scheduledFor ?? null,
          notes: escalation.notes ?? null,
          occurredAt: now,
        });
      }

      return reply.status(201).send({ success: true, escalation });
    },
  );

  /**
   * PATCH /api/timeouts/escalations — school leadership updates lifecycle progress
   * (parent outreach, makeup date, completion, details edit, or reopen).
   */
  fastify.patch(
    '/escalations',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['pupilId', 'milestoneCount'],
          additionalProperties: false,
          properties: {
            pupilId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            milestoneCount: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER, multipleOf: config.escalationStep },
            status: { enum: ['open', 'contact_pending', 'scheduled', 'completed'] },
            contactChannel: { enum: ['phone', 'email', 'in_person', 'other', null] },
            parentContactedAt: { type: 'string', nullable: true, maxLength: 64 },
            logContactAttempt: { type: 'boolean' },
            contactAttempts: { type: 'integer', minimum: 0, maximum: 100 },
            scheduledFor: { type: 'string', nullable: true, maxLength: 64 },
            notes: { type: 'string', nullable: true, maxLength: 2000 },
            reopenReason: { type: 'string', nullable: true, maxLength: 1000 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const {
        pupilId,
        milestoneCount,
        status: requestedStatus,
        contactChannel,
        parentContactedAt,
        logContactAttempt,
        contactAttempts,
        scheduledFor,
        notes,
        reopenReason,
      } = (request.body ?? {}) as {
        pupilId?: number;
        milestoneCount?: number;
        status?: EscalationStatus;
        contactChannel?: ContactChannel | null;
        parentContactedAt?: string | null;
        logContactAttempt?: boolean;
        contactAttempts?: number;
        scheduledFor?: string | null;
        notes?: string | null;
        reopenReason?: string | null;
      };

      if (!pupilId || milestoneCount === undefined || milestoneCount === null) {
        return badRequest(reply, 'PupilId und Meilenstein (3, 6, 9...) sind erforderlich.');
      }
      if (
        typeof milestoneCount !== 'number' ||
        !Number.isSafeInteger(milestoneCount) ||
        milestoneCount <= 0 ||
        milestoneCount % config.escalationStep !== 0
      ) {
        return badRequest(
          reply,
          `Der Meilenstein muss eine positive Zahl und ein Vielfaches von ${config.escalationStep} sein.`,
        );
      }

      if (!(await isSchoolLeader(user))) {
        return reply.status(403).send({
          error: 'Nur die Schulleitung kann Time-Out-Eskalationen bearbeiten.',
        });
      }

      const pupil = await getPupil(pupilId);
      if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

      const cleanNotes = notes === undefined ? undefined : (notes?.trim() || null);
      if (cleanNotes && cleanNotes.length > 2000) return badRequest(reply, 'Der Hinweis ist zu lang.');
      const cleanReopenReason = reopenReason === undefined ? undefined : (reopenReason?.trim() || null);
      if (cleanReopenReason && cleanReopenReason.length > 1000) {
        return badRequest(reply, 'Der Grund für die Wiederöffnung ist zu lang.');
      }

      const parsedScheduled = parseOptionalIsoDate(scheduledFor);
      if (parsedScheduled.provided && parsedScheduled.invalid) {
        return badRequest(reply, 'Ungültiges Datum für den Nachholtermin.');
      }
      const parsedContacted = parseOptionalIsoDate(parentContactedAt);
      if (parsedContacted.provided && parsedContacted.invalid) {
        return badRequest(reply, 'Ungültiges Datum für den Elternkontakt.');
      }

      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(timeoutIncidents)
        .where(
          and(
            eq(timeoutIncidents.pupilId, pupilId),
            eq(timeoutIncidents.kind, 'timeout'),
          ),
        );
      const totalTimeouts = countRow?.count ?? 0;
      if (milestoneCount > totalTimeouts) {
        return badRequest(
          reply,
          `Meilenstein ${milestoneCount} wurde noch nicht erreicht (${totalTimeouts} Time-Outs).`,
        );
      }

      const actorId = user.teacherId;
      if (!hasPersistedTeacherActor(actorId)) {
        return reply.status(503).send({
          error:
            'Das Bearbeiten einer Eskalation ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
          code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
        });
      }

      const now = new Date();

      const { saved, previousStatus, isReopen, isCompleting, scheduledChanged } = await db.transaction(
        async (tx) => {
          const [existing] = await tx
            .select()
            .from(timeoutEscalations)
            .where(
              and(
                eq(timeoutEscalations.pupilId, pupilId),
                eq(timeoutEscalations.milestoneCount, milestoneCount),
              ),
            )
            .limit(1);

          const prevStatus: EscalationStatus = existing?.status ?? 'open';
          const nextChannel =
            contactChannel !== undefined ? contactChannel : (existing?.contactChannel ?? null);
          const nextScheduledFor = parsedScheduled.provided
            ? parsedScheduled.value
            : (existing?.scheduledFor ?? null);

          let nextAttempts = existing?.contactAttempts ?? 0;
          if (contactAttempts !== undefined) {
            nextAttempts = contactAttempts;
          } else if (logContactAttempt) {
            nextAttempts += 1;
          } else if (
            contactChannel !== undefined &&
            contactChannel !== null &&
            nextAttempts === 0
          ) {
            nextAttempts = 1;
          }

          let nextParentContactedAt = existing?.parentContactedAt ?? null;
          if (parsedContacted.provided) {
            nextParentContactedAt = parsedContacted.value;
          } else if (logContactAttempt || (contactChannel !== undefined && contactChannel !== null && !nextParentContactedAt)) {
            nextParentContactedAt = now;
          }

          const nextNotes = cleanNotes !== undefined ? cleanNotes : (existing?.notes ?? null);

          let nextStatus: EscalationStatus;
          if (requestedStatus) {
            nextStatus = requestedStatus;
          } else if (prevStatus === 'completed') {
            nextStatus = 'completed';
          } else if (nextScheduledFor) {
            nextStatus = 'scheduled';
          } else if (nextChannel || nextParentContactedAt || nextAttempts > 0 || nextNotes) {
            nextStatus = 'contact_pending';
          } else {
            nextStatus = 'open';
          }

          const reopening = prevStatus === 'completed' && nextStatus !== 'completed';
          const completing = nextStatus === 'completed' && prevStatus !== 'completed';
          const nextCompletedAt =
            nextStatus === 'completed' ? (existing?.completedAt ?? now) : null;
          const nextReopenedAt = reopening ? now : (existing?.reopenedAt ?? null);
          const nextReopenedBy = reopening ? actorId : (existing?.reopenedBy ?? null);
          const nextReopenReason = reopening
            ? (cleanReopenReason ?? null)
            : (cleanReopenReason !== undefined ? cleanReopenReason : (existing?.reopenReason ?? null));

          const prevScheduledIso = toIsoOrNull(existing?.scheduledFor);
          const nextScheduledIso = toIsoOrNull(nextScheduledFor);
          const didScheduleChange = nextScheduledIso !== null && nextScheduledIso !== prevScheduledIso;

          const rowValues = {
            pupilId,
            milestoneCount,
            handledBy: actorId,
            handledAt: now,
            status: nextStatus,
            contactChannel: nextChannel,
            parentContactedAt: nextParentContactedAt,
            contactAttempts: nextAttempts,
            scheduledFor: nextScheduledFor,
            completedAt: nextCompletedAt,
            reopenedAt: nextReopenedAt,
            reopenedBy: nextReopenedBy,
            reopenReason: nextReopenReason,
            notes: nextNotes,
            updatedAt: now,
          };

          const [upserted] = await tx
            .insert(timeoutEscalations)
            .values(rowValues)
            .onConflictDoUpdate({
              target: [timeoutEscalations.pupilId, timeoutEscalations.milestoneCount],
              set: {
                handledBy: actorId,
                handledAt: now,
                status: nextStatus,
                contactChannel: nextChannel,
                parentContactedAt: nextParentContactedAt,
                contactAttempts: nextAttempts,
                scheduledFor: nextScheduledFor,
                completedAt: nextCompletedAt,
                reopenedAt: nextReopenedAt,
                reopenedBy: nextReopenedBy,
                reopenReason: nextReopenReason,
                notes: nextNotes,
                updatedAt: now,
              },
            })
            .returning();

          const auditAction = reopening
            ? 'TIMEOUT_ESCALATION_REOPENED'
            : completing
              ? 'TIMEOUT_ESCALATION_RESOLVED'
              : 'TIMEOUT_ESCALATION_UPDATED';

          await tx.insert(auditLogs).values({
            actorId: safeTeacherId(user.teacherId),
            action: auditAction,
            entity: 'pupil',
            entityId: String(pupilId),
            payload: {
              milestoneCount,
              previousStatus: prevStatus,
              status: nextStatus,
              contactChannel: nextChannel,
              contactAttempts: nextAttempts,
              scheduledFor: nextScheduledIso,
              completedAt: toIsoOrNull(nextCompletedAt),
              reopenReason: nextReopenReason,
              notes: nextNotes,
            },
          });

          return {
            saved: upserted,
            previousStatus: prevStatus,
            isReopen: reopening,
            isCompleting: completing,
            scheduledChanged: didScheduleChange,
          };
        },
      );

      const broadcastPayload = {
        type: 'TIMEOUT_ESCALATION_UPDATED' as const,
        classId: pupil.classId,
        pupilId,
        milestoneCount,
        status: saved.status,
        escalation: saved,
      };
      if (pupil.classId) {
        broadcastToClass(pupil.classId, broadcastPayload);
      }
      broadcastToClass(LW_CLASS_ID, broadcastPayload);

      let notifyAction: TimeoutEscalationUpdateAction | null = null;
      if (isReopen) {
        notifyAction = 'reopened';
      } else if (isCompleting) {
        notifyAction = 'completed';
      } else if (
        saved.status === 'scheduled' &&
        (previousStatus !== 'scheduled' || scheduledChanged)
      ) {
        notifyAction = 'scheduled';
      }

      if (notifyAction && pupil.classId) {
        queueTimeoutEscalationUpdateNotification({
          action: notifyAction,
          classId: pupil.classId,
          pupilId,
          pupilName: pupil.fullName ?? `Schüler #${pupilId}`,
          milestoneCount,
          teacherId: actorId,
          contactChannel: saved.contactChannel ?? null,
          scheduledFor: saved.scheduledFor ?? null,
          notes: saved.notes ?? null,
          reopenReason: saved.reopenReason ?? null,
          occurredAt: now,
        });
      }

      return reply.send({ success: true, escalation: saved });
    },
  );
};

/** Exported for tests. */
export { LW_CLASS_ID, isSchoolLeader };
