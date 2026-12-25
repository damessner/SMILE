import type { FastifyPluginAsync } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { db, getPool } from '../db/index.js';
import { auditLogs, pupils, pupilBehaviorActions, schoolClasses } from '../db/schema.js';
import { validateBehaviorTag } from '../lib/behavior-tags.js';
import { assertPasswordCurrent, badRequest, forbid, getClassAccess, getPupil, hasPersistedTeacherActor, LW_CLASS_ID, MAX_POSTGRES_INTEGER, parseIdParam, parseUuidParam, requireAuth, safeTeacherId } from '../lib/guards.js';
import { BEHAVIOR_STAGES, computePupilBehaviorStage } from '../lib/behavior-stages.js';
import { effectiveCardDemotionSteps } from '../lib/rank-demotion.js';
import { demoteBy, isRank, RANKS, type Rank } from '../lib/ranking.js';
import { getLatestRound } from '../lib/rounds.js';
import { broadcastToClass } from '../ws/live-sync.js';

function majorityProposedRank(rows: Array<{ proposed_status?: string | null }>): Rank | null {
  const counts: Record<Rank, number> = { Lehrling: 0, Geselle: 0, Meister: 0 };
  for (const row of rows) {
    if (isRank(row.proposed_status)) {
      counts[row.proposed_status] += 1;
    }
  }
  const top = Math.max(counts.Lehrling, counts.Geselle, counts.Meister);
  if (top <= 0) return null;
  // Require a strict modal leader so ties do not bias upward.
  const leaders = RANKS.filter((rank) => counts[rank] === top);
  return leaders.length === 1 ? leaders[0]! : null;
}


/**
 * Pupil roster management.
 *
 * Access rule (matches README §3): the administrator and the homeroom heads of the
 * affected class. These endpoints previously required only a valid token, so any
 * teacher could rename, reassign or archive a pupil in a class they do not teach.
 */
export const pupilRoutes: FastifyPluginAsync = async (fastify) => {
  /** POST /api/pupils — add a pupil to a class. */
  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['classId', 'fullName'],
          additionalProperties: false,
          properties: {
            classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            fullName: { type: 'string', minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { classId, fullName } = (request.body ?? {}) as { classId?: number; fullName?: string };

    if (!classId || !fullName?.trim()) {
      return badRequest(reply, 'Klasse und Schülername sind erforderlich.');
    }
    if (fullName.trim().length > 200) {
      return badRequest(reply, 'Der Name ist zu lang.');
    }

    const access = await getClassAccess(user, classId);
    if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });
    if (!access.canManagePupils) {
      return forbid(reply, 'Nur die Schulleitung oder der Klassenvorstand darf Schülerdaten anlegen.');
    }
    // `LW` is a real `school_classes` row used as the Lernwerkstatt room, not a roster
    // class. It is filtered out of every class list, so a pupil created there disappears
    // from every screen while its rows stay in the card and time-out tables.
    if (classId === LW_CLASS_ID) {
      return badRequest(reply, 'In die Lernwerkstatt können keine Schüler aufgenommen werden.');
    }

    // Atomic ID allocation. The previous MAX(id)+1 raced under concurrent requests
    // and could collide with an existing pupil. The audit row commits with the
    // mutation, so a pupil cannot be created without a trace.
    const newPupil = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(pupils)
        .values({
          id: sql`nextval('pupil_id_seq')`,
          classId,
          fullName: fullName.trim(),
          isArchived: false,
        })
        .returning();

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'ADD_PUPIL',
        entity: 'pupil',
        entityId: String(created.id),
        payload: { fullName: created.fullName, classId },
      });

      return created;
    });

    broadcastToClass(newPupil.classId, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: newPupil.classId,
      pupilId: newPupil.id,
    });

    return reply.status(201).send(newPupil);
  });

  /** POST /api/pupils/bulk — add multiple pupils to a class atomically. */
  fastify.post(
    '/bulk',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['classId', 'fullNames'],
          additionalProperties: false,
          properties: {
            classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            fullNames: {
              type: 'array',
              minItems: 1,
              maxItems: 100,
              items: { type: 'string', minLength: 1, maxLength: 200 },
            },
            skipDuplicates: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const {
        classId,
        fullNames,
        skipDuplicates = true,
      } = (request.body ?? {}) as {
        classId?: number;
        fullNames?: string[];
        skipDuplicates?: boolean;
      };

      if (!classId || !Array.isArray(fullNames) || fullNames.length === 0) {
        return badRequest(reply, 'Klasse und mindestens ein Schülername sind erforderlich.');
      }
      if (fullNames.length > 100) {
        return badRequest(reply, 'Maximal 100 Schüler können gleichzeitig importiert werden.');
      }

      const trimmedNames: string[] = [];
      for (const rawName of fullNames) {
        const trimmed = typeof rawName === 'string' ? rawName.trim() : '';
        if (!trimmed) {
          return badRequest(reply, 'Schülernamen dürfen nicht leer sein.');
        }
        if (trimmed.length > 200) {
          return badRequest(reply, 'Ein oder mehrere Namen sind zu lang (maximal 200 Zeichen).');
        }
        trimmedNames.push(trimmed);
      }

      const access = await getClassAccess(user, classId);
      if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });
      if (!access.canManagePupils) {
        return forbid(reply, 'Nur die Schulleitung oder der Klassenvorstand darf Schülerdaten anlegen.');
      }
      if (classId === LW_CLASS_ID) {
        return badRequest(reply, 'In die Lernwerkstatt können keine Schüler aufgenommen werden.');
      }

      const { created, skippedNames } = await db.transaction(async (tx) => {
        const toInsert: string[] = [];
        const skipped: string[] = [];

        if (skipDuplicates) {
          const existingActive = await tx
            .select({ fullName: pupils.fullName })
            .from(pupils)
            .where(and(eq(pupils.classId, classId), eq(pupils.isArchived, false)));

          const seen = new Set(
            existingActive.map((row) => row.fullName.trim().toLocaleLowerCase('de-AT')),
          );

          for (const name of trimmedNames) {
            const key = name.toLocaleLowerCase('de-AT');
            if (seen.has(key)) {
              skipped.push(name);
            } else {
              seen.add(key);
              toInsert.push(name);
            }
          }
        } else {
          toInsert.push(...trimmedNames);
        }

        if (toInsert.length === 0) {
          return { created: [] as Array<typeof pupils.$inferSelect>, skippedNames: skipped };
        }

        const inserted = await tx
          .insert(pupils)
          .values(
            toInsert.map((name) => ({
              id: sql`nextval('pupil_id_seq')`,
              classId,
              fullName: name,
              isArchived: false,
            })),
          )
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'BULK_ADD_PUPILS',
          entity: 'pupil',
          entityId: String(classId),
          payload: {
            classId,
            createdCount: inserted.length,
            skippedCount: skipped.length,
            pupilIds: inserted.map((p) => p.id),
            fullNames: inserted.map((p) => p.fullName),
            skippedNames: skipped,
          },
        });

        return { created: inserted, skippedNames: skipped };
      });

      if (created.length > 0) {
        broadcastToClass(classId, {
          type: 'PUPIL_ROSTER_CHANGED',
          classId,
        });
      }

      return reply.status(201).send({
        pupils: created,
        createdCount: created.length,
        skippedCount: skippedNames.length,
        skippedNames,
      });
    },
  );

  /** PUT /api/pupils/:id — edit name and/or move to another class. */
  fastify.put(
    '/:id',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            fullName: { type: 'string', minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    const pid = parseIdParam(id, 'id');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');

    const { fullName, classId } = (request.body ?? {}) as { fullName?: string; classId?: number };
    if (fullName !== undefined && !fullName.trim()) {
      return badRequest(reply, 'Der Name darf nicht leer sein.');
    }
    if (fullName && fullName.trim().length > 200) {
      return badRequest(reply, 'Der Name ist zu lang.');
    }

    const existing = await getPupil(pid);
    if (!existing) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    // Must be allowed in the current class...
    const currentAccess = await getClassAccess(user, existing.classId);
    if (!currentAccess.canManagePupils) {
      return forbid(reply, 'Nur die Schulleitung oder der Klassenvorstand darf Schülerdaten ändern.');
    }

    // ...and, when moving the pupil, in the destination class too.
    if (classId !== undefined && classId !== existing.classId) {
      if (classId === LW_CLASS_ID) {
        // Same reason as the create path: the Lernwerkstatt room is not a roster class, and
        // a pupil parked there is invisible on every roster but still present in the
        // behaviour tables.
        return badRequest(reply, 'In die Lernwerkstatt können keine Schüler verschoben werden.');
      }
      const targetAccess = await getClassAccess(user, classId);
      if (!targetAccess.exists) return reply.status(404).send({ error: 'Zielklasse nicht gefunden' });
      if (!targetAccess.canManagePupils) {
        return forbid(reply, 'Sie dürfen Schüler nicht in diese Zielklasse verschieben.');
      }
    }

    const updates: Partial<typeof pupils.$inferInsert> = {};
    if (fullName !== undefined && fullName.trim()) updates.fullName = fullName.trim();
    if (classId !== undefined) updates.classId = classId;

    if (Object.keys(updates).length === 0) {
      return badRequest(reply, 'Keine Änderung übermittelt.');
    }

    const updatedPupil = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(pupils)
        .set(updates)
        .where(sql`${pupils.id} = ${pid}`)
        .returning();

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'UPDATE_PUPIL',
        entity: 'pupil',
        entityId: String(pid),
        payload: {
          previous: { fullName: existing.fullName, classId: existing.classId },
          updated: { fullName: updated.fullName, classId: updated.classId },
        },
      });

      return updated;
    });

    broadcastToClass(updatedPupil.classId, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: updatedPupil.classId,
      pupilId: updatedPupil.id,
    });
    if (updatedPupil.classId !== existing.classId) {
      broadcastToClass(existing.classId, {
        type: 'PUPIL_ROSTER_CHANGED',
        classId: existing.classId,
        pupilId: updatedPupil.id,
      });
    }

    return reply.send(updatedPupil);
  });

  /** DELETE /api/pupils/:id — soft-delete (archive). History is preserved. */
  fastify.delete('/:id', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    const pid = parseIdParam(id, 'id');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');

    const existing = await getPupil(pid);
    if (!existing) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    const access = await getClassAccess(user, existing.classId);
    if (!access.canManagePupils) {
      return forbid(reply, 'Nur die Schulleitung oder der Klassenvorstand darf Schüler archivieren.');
    }
    if (existing.isArchived) {
      return badRequest(reply, 'Dieser Schüler ist bereits archiviert.');
    }

    const archived = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(pupils)
        .set({ isArchived: true })
        .where(sql`${pupils.id} = ${pid}`)
        .returning();

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'ARCHIVE_PUPIL',
        entity: 'pupil',
        entityId: String(pid),
        payload: { fullName: existing.fullName, classId: existing.classId },
      });

      return row;
    });

    broadcastToClass(existing.classId, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: existing.classId,
      pupilId: pid,
    });

    return reply.send({ success: true, message: 'Schüler wurde archiviert', pupil: archived });
  });

  /**
   * GET /api/pupils/:id/behavior-profile — get behavioral staging, cards, timeouts, and actions.
   */
  fastify.get('/:id/behavior-profile', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const pid = parseIdParam(id, 'id');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');

    const pupil = await getPupil(pid);
    if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    // Archived pupils are readable on purpose: this is the only route that returns a
    // pupil's full behaviour record (cards, time-outs, stage actions, rank), and the
    // archive is irreversible. Refusing it would make the history of every past cohort
    // unreachable for the Klassenvorstand, the Schulleitung and any print/export. The
    // "no new official write on an invisible pupil" rule belongs on the write routes.
    const access = await getClassAccess(user, pupil.classId);
    if (!access.canRead) {
      return reply.status(403).send({ error: 'Keine Zugriffsberechtigung für diese Klasse' });
    }

    const [classResult, round, cardRows, timeoutRows, actionRows] = await Promise.all([
      db
        .select({ id: schoolClasses.id, name: schoolClasses.name, grade: schoolClasses.grade })
        .from(schoolClasses)
        .where(eq(schoolClasses.id, pupil.classId))
        .limit(1),
      getLatestRound(),
      // Exclude consequence-free cooldown cards so only real red/yellow/green cards count.
      getPool().query(
        `SELECT bc.id, bc.card_type, bc.tag_id, bt.label AS tag_label, bc.note, bc.created_at, bc.teacher_id,
                t.short_name AS teacher_short, COALESCE(t.full_name, 'Lehrkraft') AS teacher_name
           FROM behavior_cards bc
           LEFT JOIN teachers t ON t.id = bc.teacher_id
           LEFT JOIN behavior_tags bt ON bt.id = bc.tag_id
          WHERE bc.pupil_id = $1
            AND bc.revoked_at IS NULL
            AND bc.card_type IN ('green', 'yellow', 'red')
          ORDER BY bc.created_at DESC`,
        [pid]
      ),
      getPool().query(
        `SELECT ti.id, ti.sent_at, ti.recorded_at, ti.retroactive, ti.task_assignment, ti.tag_id, bt.label AS tag_label, ti.kind, ti.status, ti.resolved_at, ti.resolution_note,
                t.short_name AS sent_by_short,
                rt.short_name AS resolved_by_short
           FROM timeout_incidents ti
           LEFT JOIN teachers t ON t.id = ti.sent_by_teacher_id
           LEFT JOIN teachers rt ON rt.id = ti.resolved_by
           LEFT JOIN behavior_tags bt ON bt.id = ti.tag_id
          WHERE ti.pupil_id = $1
          ORDER BY ti.sent_at DESC`,
        [pid]
      ),
      getPool().query(
        `SELECT pba.id, pba.pupil_id, pba.stage_level, pba.stage_title, pba.status,
                pba.action_date, pba.teacher_id, pba.tag_id, bt.label AS tag_label, pba.notes, pba.created_at,
                t.short_name AS teacher_short, COALESCE(t.full_name, 'Lehrkraft') AS teacher_name
           FROM pupil_behavior_actions pba
           LEFT JOIN teachers t ON t.id = pba.teacher_id
           LEFT JOIN behavior_tags bt ON bt.id = pba.tag_id
          WHERE pba.pupil_id = $1
          ORDER BY pba.action_date DESC, pba.created_at DESC`,
        [pid]
      ),
    ]);
    const [classRow] = classResult;

    const greenCount = cardRows.rows.filter((c: any) => c.card_type === 'green').length;
    const yellowCount = cardRows.rows.filter((c: any) => c.card_type === 'yellow').length;
    const redCount = cardRows.rows.filter((c: any) => c.card_type === 'red').length;
    // A consequence-free Cool-Down is not a Time-Out for behaviour staging.
    const timeoutCount = timeoutRows.rows.filter(
      (row: { kind?: string | null }) => row.kind !== 'cooldown',
    ).length;

    const calculation = computePupilBehaviorStage(greenCount, yellowCount, redCount, timeoutCount);

    // Resolve rank strictly within the latest round: confirmed final_ranks first
    // (with post-confirmation card demotions applied), then majority
    // evaluations.proposed_status demoted by active cards, else 'Geselle'.
    let currentRank: Rank = 'Geselle';
    const roundId = round?.id ?? null;
    if (roundId) {
      const rankRows = await getPool().query<{
        rank: string;
        confirmed_at: Date | string | null;
      }>(
        `SELECT rank, confirmed_at FROM final_ranks WHERE pupil_id = $1 AND round_id = $2 ORDER BY confirmed_at DESC LIMIT 1`,
        [pid, roundId]
      );
      const cardInputs = cardRows.rows.map(
        (c: { card_type: string; created_at?: Date | string | null }) => ({
          cardType: c.card_type,
          createdAt: c.created_at ?? null,
        }),
      );
      const confirmedRank = rankRows.rows[0]?.rank;
      if (isRank(confirmedRank)) {
        const postConfirmSteps = effectiveCardDemotionSteps(
          cardInputs,
          round,
          rankRows.rows[0]?.confirmed_at ?? null,
        );
        currentRank = demoteBy(confirmedRank, postConfirmSteps);
      } else {
        const evalRows = await getPool().query<{ proposed_status: string | null }>(
          `SELECT proposed_status
             FROM evaluations
            WHERE pupil_id = $1 AND round_id = $2 AND proposed_status IS NOT NULL`,
          [pid, roundId]
        );
        const majorityRank = majorityProposedRank(evalRows.rows);
        if (majorityRank) {
          currentRank = demoteBy(majorityRank, effectiveCardDemotionSteps(cardInputs, round));
        }
      }
    }

    return reply.send({
      pupil: {
        id: pupil.id,
        fullName: pupil.fullName,
        classId: pupil.classId,
        className: classRow?.name || '',
        currentRank,
      },
      stages: BEHAVIOR_STAGES,
      calculation,
      cards: cardRows.rows,
      timeouts: timeoutRows.rows,
      actions: actionRows.rows,
    });
  });

  /**
   * POST /api/pupils/:id/behavior-actions — record an action taken for a behavior stage.
   */
  fastify.post(
    '/:id/behavior-actions',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['stageLevel', 'stageTitle'],
          additionalProperties: false,
          properties: {
            stageLevel: { type: 'integer', minimum: -10, maximum: 10 },
            stageTitle: { type: 'string', minLength: 1, maxLength: 100 },
            notes: { type: 'string', nullable: true, maxLength: 1000 },
            tagId: { type: 'string', nullable: true, maxLength: 64 },
            status: { enum: ['pending', 'completed', 'acknowledged'] },
          },
        },
      },
    },
    async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    const pid = parseIdParam(id, 'id');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');

    const pupil = await getPupil(pid);
    if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    const access = await getClassAccess(user, pupil.classId);
    if (!access.canRecord && !access.isKv && !access.isHeadmaster && !access.isAdmin) {
      return forbid(reply, 'Keine Berechtigung zum Dokumentieren von Verhaltensmaßnahmen für diese Klasse.');
    }
    if (pupil.isArchived) {
      return badRequest(
        reply,
        'Für archivierte Schüler*innen können keine Verhaltensmaßnahmen dokumentiert werden.',
      );
    }

    const { stageLevel, stageTitle, notes, tagId, status } = (request.body ?? {}) as {
      stageLevel?: number;
      stageTitle?: string;
      notes?: string;
      tagId?: string | null;
      status?: 'pending' | 'completed' | 'acknowledged';
    };

    if (
      typeof stageLevel !== 'number' ||
      !Number.isSafeInteger(stageLevel) ||
      stageLevel < -10 ||
      stageLevel > 10 ||
      !stageTitle?.trim()
    ) {
      return badRequest(reply, 'Gültige Stufe (-10 bis +10) und Titel der Maßnahme sind erforderlich.');
    }

    let selectedTag: { id: string; label: string } | null = null;
    if (tagId !== undefined && tagId !== null && tagId.trim() !== '') {
      const validation = await validateBehaviorTag(tagId, 'stage_action');
      if (!validation.ok) {
        return badRequest(reply, validation.error);
      }
      selectedTag = { id: validation.tag.id, label: validation.tag.label };
    }

    // Bound to a const so the `is number` narrowing survives into the transaction
    // callback. `pupil_behavior_actions.teacher_id` is a NOT NULL foreign key; the
    // former `?? 0` attributed the record to a phantom teacher row instead of failing.
    const actorId = user.teacherId;
    if (!hasPersistedTeacherActor(actorId)) {
      return reply.status(503).send({
        error:
          'Das Dokumentieren einer Verhaltensmaßnahme ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
        code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
      });
    }

    const action = await db.transaction(async (tx) => {
      const [recorded] = await tx
        .insert(pupilBehaviorActions)
        .values({
          pupilId: pid,
          stageLevel,
          stageTitle: stageTitle.trim(),
          status: status || 'completed',
          teacherId: actorId,
          tagId: selectedTag?.id ?? null,
          notes: notes?.trim() || null,
        })
        .returning();

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'BEHAVIOR_STAGE_ACTION_RECORDED',
        entity: 'pupil',
        entityId: String(pid),
        payload: {
          actionId: recorded.id,
          stageLevel,
          stageTitle,
          tagId: selectedTag?.id ?? null,
          tagLabel: selectedTag?.label ?? null,
          notes: notes?.trim(),
        },
      });

      return recorded;
    });

    broadcastToClass(pupil.classId, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: pupil.classId,
      pupilId: pid,
    });

    return reply.status(201).send({ ...action, tagLabel: selectedTag?.label ?? null });
  });

  /**
   * DELETE /api/pupils/:id/behavior-actions/:actionId — revoke/delete an action record.
   */
  fastify.delete('/:id/behavior-actions/:actionId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id, actionId } = request.params as { id: string; actionId: string };
    const pid = parseIdParam(id, 'id');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');
    if (!parseUuidParam(actionId)) {
      return badRequest(reply, 'Ungültige Maßnahmen-ID.');
    }

    const pupil = await getPupil(pid);
    if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    // Select the action by BOTH id AND pupilId to prevent cross-pupil IDOR
    const [existing] = await db
      .select()
      .from(pupilBehaviorActions)
      .where(and(eq(pupilBehaviorActions.id, actionId), eq(pupilBehaviorActions.pupilId, pid)))
      .limit(1);

    if (!existing) return reply.status(404).send({ error: 'Maßnahme nicht gefunden' });

    const access = await getClassAccess(user, pupil.classId);
    const isAuthor =
      user.role !== 'pupil' &&
      hasPersistedTeacherActor(user.teacherId) &&
      existing.teacherId === user.teacherId;
    if (!isAuthor && !access.isKv && !access.isHeadmaster && !access.isAdmin) {
      return forbid(reply, 'Nur der Ersteller, KV oder Schulleitung darf diese Maßnahme löschen.');
    }

    await db.transaction(async (tx) => {
      await tx.delete(pupilBehaviorActions).where(eq(pupilBehaviorActions.id, actionId));
      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'BEHAVIOR_STAGE_ACTION_DELETED',
        entity: 'pupil',
        entityId: String(pid),
        payload: { actionId, stageLevel: existing.stageLevel, stageTitle: existing.stageTitle },
      });
    });

    broadcastToClass(pupil.classId, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: pupil.classId,
      pupilId: pid,
    });

    return reply.send({ success: true });
  });
};
