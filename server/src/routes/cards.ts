import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { db, getPool } from '../db/index.js';
import { auditLogs, behaviorCards, behaviorTags } from '../db/schema.js';
import { combineTagAndNote, validateBehaviorTag } from '../lib/behavior-tags.js';
import { config } from '../config.js';
import {
  assertPasswordCurrent,
  badRequest,
  findPupilInClass,
  getClassAccess,
  getGlobalAccess,
  getPupil,
  hasPersistedTeacherActor,
  MAX_POSTGRES_INTEGER,
  mayRecordBehaviourSchoolWide,
  parseIdParam,
  parseUuidParam,
  requireAuth,
  safeTeacherId,
} from '../lib/guards.js';
import { broadcastToClass } from '../ws/live-sync.js';
import { queueRedCardRankChange } from '../lib/teams.js';
import { queueClassEventNotification } from '../lib/notification-events.js';
import { queueWebUntisClassregCorrection, queueWebUntisClassregEvent } from '../lib/webuntis/sync.js';
import {
  extractIdempotencyKey,
  lookupIdempotentResponse,
  storeIdempotentResponse,
} from '../lib/idempotency.js';

const CARD_TYPES = new Set(['green', 'yellow', 'red']);
const MAX_BULK_CARD_BATCH = 60;

type CardType = 'green' | 'yellow' | 'red';
type BulkCardType = 'green' | 'yellow';

class BulkRevokeConflictError extends Error {
  constructor() {
    super('Bulk revoke conflict');
    this.name = 'BulkRevokeConflictError';
  }
}

function canModifyCard(
  user: ReturnType<typeof requireAuth>,
  card: { teacherId: number },
  access: Awaited<ReturnType<typeof getClassAccess>>,
): { isIssuer: boolean; allowed: boolean } {
  // A pupil-role account linked to the issuing teacher row must not inherit
  // issuer rights (fail-closed, same rule as getClassAccess).
  const isIssuer = user.role !== 'pupil' && user.teacherId != null && card.teacherId === user.teacherId;
  return {
    isIssuer,
    allowed: isIssuer || access.isKv || access.isHeadmaster || access.isAdmin,
  };
}

export const cardRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * POST /api/cards — issue a green, yellow or red card.
   *
   * Now requires class access and validates that the pupil really is in that class.
   * Previously any authenticated teacher could file a red card (instant rank loss)
   * against a pupil of any class.
   */
  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['pupilId', 'classId', 'cardType'],
          additionalProperties: false,
          properties: {
            pupilId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
            cardType: { enum: ['green', 'yellow', 'red'] },
            note: { type: 'string', nullable: true, maxLength: 2000 },
            tagId: { type: 'string', nullable: true, maxLength: 64 },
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

    const { pupilId, classId, cardType, note, tagId } = (request.body ?? {}) as {
      pupilId?: number;
      classId?: number;
      cardType?: string;
      note?: string;
      tagId?: string | null;
    };

    if (!pupilId || !classId || !cardType) {
      return badRequest(reply, 'Pupil, class, and cardType are required');
    }
    if (!CARD_TYPES.has(cardType)) {
      return badRequest(reply, 'Unbekannter Kartentyp.');
    }
    const typedCard = cardType as CardType;

    const cleanNote = note?.trim();
    if (cleanNote && cleanNote.length > 2000) {
      return badRequest(reply, 'Die Begründung ist zu lang.');
    }

    let selectedTag: { id: string; label: string } | null = null;
    if (tagId !== undefined && tagId !== null && tagId.trim() !== '') {
      const validation = await validateBehaviorTag(tagId, typedCard);
      if (!validation.ok) {
        return badRequest(reply, validation.error);
      }
      selectedTag = { id: validation.tag.id, label: validation.tag.label };
    }

    // A red card costs the pupil a rank, so it must be justified by a preset tag or note.
    if (typedCard === 'red' && !cleanNote && !selectedTag) {
      return badRequest(
        reply,
        'Für eine Rote Karte (Rangverlust) ist ein Verhaltenstag oder eine Begründung / Vorfallsbeschreibung zwingend erforderlich',
      );
    }

    const access = await getClassAccess(user, classId);
    if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });

    // A teacher outside the class may still act here when the school runs the
    // school-wide behaviour policy (supervision, break duty, "Alle Klassen"). The
    // write stays attributable and is audited below; it does not widen any other
    // class-scoped permission.
    const crossClass = !access.canRecord;
    if (crossClass && !mayRecordBehaviourSchoolWide(user, config.behaviourSchoolWide)) {
      return reply.status(403).send({
        error: 'Sie unterrichten diese Klasse nicht und dürfen dort keine Karten vergeben.',
      });
    }

    const pupil = await findPupilInClass(pupilId, classId);
    if (!pupil) {
      // Without this the card lands on a pupil/class pair that never existed, and
      // the per-class aggregates silently mis-count.
      return badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');
    }

    // Bound to a const so the `is number` narrowing survives into the transaction
    // callback. `behavior_cards.teacher_id` is a NOT NULL foreign key; the former
    // `?? 0` attributed the card to a phantom teacher row instead of failing.
    const actorId = user.teacherId;
    if (!hasPersistedTeacherActor(actorId)) {
      return reply.status(503).send({
        error:
          'Das Ausstellen einer Karte ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
        code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
      });
    }

    const combinedNote = combineTagAndNote(selectedTag?.label, cleanNote);

    // A red card costs the pupil a rank, so the card and its audit row commit
    // together; a rank loss with no RED_CARD_ISSUED row cannot be explained later.
    const card = await db.transaction(async (tx) => {
      const [issued] = await tx
        .insert(behaviorCards)
        .values({
          pupilId,
          classId,
          teacherId: actorId,
          cardType: typedCard,
          tagId: selectedTag?.id ?? null,
          note: cleanNote || null,
        })
        .returning();

      if (typedCard === 'red') {
        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'RED_CARD_ISSUED',
          entity: 'pupil',
          entityId: String(pupilId),
          payload: {
            classId,
            tagId: selectedTag?.id ?? null,
            tagLabel: selectedTag?.label ?? null,
            note: cleanNote ?? null,
            reason: 'Instant rank loss',
          },
        });
      }

      // Cross-class behaviour is a school-wide capability, so it gets its own audit
      // row even for green/yellow cards that are not otherwise audited. This is how
      // leadership can answer "who gave this card in a class they do not teach?".
      if (crossClass) {
        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'CROSS_CLASS_BEHAVIOUR_CARD',
          entity: 'pupil',
          entityId: String(pupilId),
          payload: {
            classId,
            cardType: typedCard,
            tagId: selectedTag?.id ?? null,
            tagLabel: selectedTag?.label ?? null,
            note: cleanNote ?? null,
          },
        });
      }

      return issued;
    });

    const cardWithTag = {
      ...card,
      tagLabel: selectedTag?.label ?? null,
    };

    // Yellow-card escalation alert.
    let alertTriggered = false;
    if (typedCard === 'yellow') {
      const since = new Date();
      since.setDate(since.getDate() - config.yellowCardAlertWindowDays);
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(behaviorCards)
        .where(
          and(
            eq(behaviorCards.pupilId, pupilId),
            eq(behaviorCards.cardType, 'yellow'),
            isNull(behaviorCards.revokedAt),
            gte(behaviorCards.createdAt, since),
          ),
        );
      alertTriggered = (row?.count ?? 0) >= config.yellowCardAlertThreshold;
    }

    broadcastToClass(classId, { type: 'CARD_ISSUED', card: cardWithTag, alertTriggered });

    queueClassEventNotification({
      type: typedCard,
      classId,
      pupilName: pupil.fullName,
      teacherId: actorId,
      note: combinedNote,
    });

    if (typedCard === 'yellow' || typedCard === 'red') {
      queueWebUntisClassregEvent({
        pupilId,
        classId,
        type: typedCard,
        note: combinedNote,
        teacherUserId: user.id,
        sourceId: card.id,
      });
    }

    if (typedCard === 'red' || typedCard === 'yellow') {
      queueRedCardRankChange({
        pupilId,
        classId,
        actorTeacherId: actorId,
        direction: 'issued',
        cardType: typedCard,
        cardId: card.id,
        source:
          typedCard === 'red'
            ? 'Rote Karte'
            : `${config.yellowCardRankLossThreshold} Gelbe Karten`,
        note: combinedNote,
      });
    }

    const responseBody = { card: cardWithTag, alertTriggered };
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
   * POST /api/cards/bulk — atomically issue a green or yellow card to 1–60 unique pupils.
   *
   * Red cards are intentionally excluded from the schema because they trigger instant
   * rank loss and require per-pupil confirmation. Every class permission and pupil
   * membership check runs before opening the transaction so any invalid target rejects
   * the whole batch with zero rows written.
   */
  fastify.post(
    '/bulk',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['items', 'cardType'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              minItems: 1,
              maxItems: MAX_BULK_CARD_BATCH,
              items: {
                type: 'object',
                required: ['pupilId', 'classId'],
                additionalProperties: false,
                properties: {
                  pupilId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
                  classId: { type: 'integer', minimum: 1, maximum: MAX_POSTGRES_INTEGER },
                },
              },
            },
            cardType: { enum: ['green', 'yellow'] },
            note: { type: 'string', nullable: true, maxLength: 2000 },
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

      const { items, cardType, note } = (request.body ?? {}) as {
        items?: Array<{ pupilId: number; classId: number }>;
        cardType?: string;
        note?: string | null;
      };

      if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BULK_CARD_BATCH) {
        return badRequest(reply, `Es müssen zwischen 1 und ${MAX_BULK_CARD_BATCH} Schüler*innen angegeben werden.`);
      }
      if (cardType !== 'green' && cardType !== 'yellow') {
        return badRequest(reply, 'Für Sammelvergaben sind nur Grüne oder Gelbe Karten zulässig.');
      }
      const typedCard: BulkCardType = cardType;

      const seenPupilIds = new Set<number>();
      for (const item of items) {
        if (seenPupilIds.has(item.pupilId)) {
          return badRequest(reply, 'Doppelte Schüler*innen in einer Sammelvergabe sind nicht zulässig.');
        }
        seenPupilIds.add(item.pupilId);
      }

      const cleanNote = note?.trim() || null;
      if (cleanNote && cleanNote.length > 2000) {
        return badRequest(reply, 'Die Begründung ist zu lang.');
      }

      const actorId = user.teacherId;
      if (!hasPersistedTeacherActor(actorId)) {
        return reply.status(503).send({
          error:
            'Das Ausstellen einer Karte ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
          code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
        });
      }

      // Validate class access once per unique class before writing anything.
      const uniqueClassIds = Array.from(new Set(items.map((item) => item.classId)));
      const accessByClassId = new Map<number, Awaited<ReturnType<typeof getClassAccess>>>();
      for (const cid of uniqueClassIds) {
        const access = await getClassAccess(user, cid);
        if (!access.exists) {
          return reply.status(404).send({ error: 'Klasse nicht gefunden' });
        }
        const crossClass = !access.canRecord;
        if (crossClass && !mayRecordBehaviourSchoolWide(user, config.behaviourSchoolWide)) {
          return reply.status(403).send({
            error: 'Sie unterrichten diese Klasse nicht und dürfen dort keine Karten vergeben.',
          });
        }
        accessByClassId.set(cid, access);
      }

      // Validate every pupil belongs to its claimed class before opening the transaction.
      const validatedTargets: Array<{
        pupilId: number;
        classId: number;
        pupilName: string;
        crossClass: boolean;
      }> = [];
      for (const item of items) {
        const pupil = await findPupilInClass(item.pupilId, item.classId);
        if (!pupil) {
          return badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');
        }
        const access = accessByClassId.get(item.classId)!;
        validatedTargets.push({
          pupilId: item.pupilId,
          classId: item.classId,
          pupilName: pupil.fullName,
          crossClass: !access.canRecord,
        });
      }

      const createdCards = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(behaviorCards)
          .values(
            validatedTargets.map((target) => ({
              pupilId: target.pupilId,
              classId: target.classId,
              teacherId: actorId,
              cardType: typedCard,
              note: cleanNote,
            })),
          )
          .returning();

        const crossClassTargets = validatedTargets.filter((target) => target.crossClass);
        if (crossClassTargets.length > 0) {
          await tx.insert(auditLogs).values(
            crossClassTargets.map((target) => ({
              actorId: safeTeacherId(user.teacherId),
              action: 'CROSS_CLASS_BEHAVIOUR_CARD',
              entity: 'pupil',
              entityId: String(target.pupilId),
              payload: {
                classId: target.classId,
                cardType: typedCard,
                note: cleanNote,
                bulk: true,
              },
            })),
          );
        }

        return inserted;
      });

      // Evaluate yellow-card escalation alerts across all affected pupils.
      let alertPupilIds: number[] = [];
      if (typedCard === 'yellow') {
        const since = new Date();
        since.setDate(since.getDate() - config.yellowCardAlertWindowDays);
        const targetPupilIds = validatedTargets.map((target) => target.pupilId);
        const counts = await db
          .select({
            pupilId: behaviorCards.pupilId,
            count: sql<number>`count(*)::int`,
          })
          .from(behaviorCards)
          .where(
            and(
              inArray(behaviorCards.pupilId, targetPupilIds),
              eq(behaviorCards.cardType, 'yellow'),
              isNull(behaviorCards.revokedAt),
              gte(behaviorCards.createdAt, since),
            ),
          )
          .groupBy(behaviorCards.pupilId);

        alertPupilIds = counts
          .filter((row) => (row.count ?? 0) >= config.yellowCardAlertThreshold)
          .map((row) => row.pupilId);
      }

      const alertPupilSet = new Set(alertPupilIds);
      const cardsByClass = new Map<number, typeof createdCards>();
      for (const card of createdCards) {
        const group = cardsByClass.get(card.classId) ?? [];
        group.push(card);
        cardsByClass.set(card.classId, group);
      }

      for (const [cid, classCards] of cardsByClass) {
        const classAlertPupilIds = classCards
          .map((c) => c.pupilId)
          .filter((pid) => alertPupilSet.has(pid));
        broadcastToClass(cid, {
          type: 'CARDS_BULK_ISSUED',
          classId: cid,
          cards: classCards,
          cardType: typedCard,
          alertTriggered: classAlertPupilIds.length > 0,
          alertPupilIds: classAlertPupilIds,
        });
      }

      const pupilNameById = new Map(validatedTargets.map((t) => [t.pupilId, t.pupilName]));
      for (const card of createdCards) {
        const pupilName = pupilNameById.get(card.pupilId) ?? '';
        queueClassEventNotification({
          type: typedCard,
          classId: card.classId,
          pupilName,
          teacherId: actorId,
          note: cleanNote,
        });

        if (typedCard === 'yellow') {
          queueWebUntisClassregEvent({
            pupilId: card.pupilId,
            classId: card.classId,
            type: 'yellow',
            note: cleanNote,
            teacherUserId: user.id,
            sourceId: card.id,
          });
          queueRedCardRankChange({
            pupilId: card.pupilId,
            classId: card.classId,
            actorTeacherId: actorId,
            direction: 'issued',
            cardType: 'yellow',
            cardId: card.id,
            source: `${config.yellowCardRankLossThreshold} Gelbe Karten`,
            note: cleanNote,
          });
        }
      }

      const responseBody = {
        cards: createdCards,
        alertTriggered: alertPupilIds.length > 0,
        alertPupilIds,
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
    },
  );

  /**
   * POST /api/cards/bulk-revoke — atomically withdraw a batch of cards (e.g. toast undo).
   *
   * Every card is verified for existence, active state, and caller permission before
   * revoking any row.
   */
  fastify.post(
    '/bulk-revoke',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['cardIds'],
          additionalProperties: false,
          properties: {
            cardIds: {
              type: 'array',
              minItems: 1,
              maxItems: MAX_BULK_CARD_BATCH,
              items: { type: 'string', minLength: 1 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { cardIds } = (request.body ?? {}) as { cardIds?: string[] };
      if (!Array.isArray(cardIds) || cardIds.length === 0 || cardIds.length > MAX_BULK_CARD_BATCH) {
        return badRequest(reply, `Es müssen zwischen 1 und ${MAX_BULK_CARD_BATCH} Karten-IDs angegeben werden.`);
      }

      const seenIds = new Set<string>();
      for (const id of cardIds) {
        if (!parseUuidParam(id)) {
          return badRequest(reply, 'Ungültige Karten-ID.');
        }
        if (seenIds.has(id)) {
          return badRequest(reply, 'Doppelte Karten-IDs sind nicht zulässig.');
        }
        seenIds.add(id);
      }

      const existingCards = await db
        .select()
        .from(behaviorCards)
        .where(inArray(behaviorCards.id, cardIds));

      if (existingCards.length !== cardIds.length) {
        return reply.status(404).send({ error: 'Eine oder mehrere Karten wurden nicht gefunden.' });
      }
      if (existingCards.some((card) => Boolean(card.revokedAt))) {
        return badRequest(reply, 'Mindestens eine Karte wurde bereits zurückgezogen.');
      }

      const uniqueClassIds = Array.from(new Set(existingCards.map((card) => card.classId)));
      const accessByClassId = new Map<number, Awaited<ReturnType<typeof getClassAccess>>>();
      for (const cid of uniqueClassIds) {
        accessByClassId.set(cid, await getClassAccess(user, cid));
      }

      const isIssuerByCardId = new Map<string, boolean>();
      for (const card of existingCards) {
        const access = accessByClassId.get(card.classId)!;
        const { isIssuer, allowed } = canModifyCard(user, card, access);
        if (!allowed) {
          return reply.status(403).send({
            error:
              'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karten zurückziehen.',
          });
        }
        isIssuerByCardId.set(card.id, isIssuer);
      }

      let revokedRows: typeof existingCards;
      try {
        revokedRows = await db.transaction(async (tx) => {
          const rows = await tx
            .update(behaviorCards)
            .set({ revokedAt: new Date(), revokedBy: safeTeacherId(user.teacherId) })
            .where(and(inArray(behaviorCards.id, cardIds), isNull(behaviorCards.revokedAt)))
            .returning();

          if (rows.length !== cardIds.length) {
            throw new BulkRevokeConflictError();
          }

          await tx.insert(auditLogs).values(
            rows.map((row) => ({
              actorId: safeTeacherId(user.teacherId),
              action: 'CARD_REVOKED',
              entity: 'pupil',
              entityId: String(row.pupilId),
              payload: {
                cardId: row.id,
                cardType: row.cardType,
                wasIssuer: isIssuerByCardId.get(row.id) ?? false,
                bulk: true,
              },
            })),
          );

          return rows;
        });
      } catch (err) {
        if (err instanceof BulkRevokeConflictError) {
          return badRequest(reply, 'Mindestens eine Karte wurde soeben von jemand anderem zurückgezogen.');
        }
        throw err;
      }

      const revokedByClass = new Map<number, typeof revokedRows>();
      for (const row of revokedRows) {
        const group = revokedByClass.get(row.classId) ?? [];
        group.push(row);
        revokedByClass.set(row.classId, group);
      }

      for (const [cid, classRows] of revokedByClass) {
        broadcastToClass(cid, {
          type: 'CARDS_BULK_REVOKED',
          classId: cid,
          cardIds: classRows.map((r) => r.id),
          pupilIds: classRows.map((r) => r.pupilId),
        });
      }

      for (const row of revokedRows) {
        if (row.cardType === 'yellow' || row.cardType === 'red') {
          queueWebUntisClassregCorrection({
            pupilId: row.pupilId,
            classId: row.classId,
            type: row.cardType,
            note: row.note,
            occurredAt: row.createdAt,
            teacherUserId: user.id,
            sourceId: row.id,
          });
          queueRedCardRankChange({
            pupilId: row.pupilId,
            classId: row.classId,
            actorTeacherId: user.teacherId ?? null,
            direction: 'revoked',
            cardType: row.cardType,
            cardId: row.id,
            cardCreatedAt: row.createdAt,
            source:
              row.cardType === 'red'
                ? 'Rote Karte'
                : `${config.yellowCardRankLossThreshold} Gelbe Karten`,
            note: row.note,
          });
        }
      }

      return reply.send({ success: true, cards: revokedRows, revokedCount: revokedRows.length });
    },
  );

  /**
   * PUT /api/cards/:id/note — add or amend the note on an existing active card.
   *
   * Restricted to the issuing teacher, the homeroom heads of that class, and the
   * school administration. Red cards retain their mandatory reason invariant.
   */
  fastify.put(
    '/:id/note',
    {
      preValidation: [fastify.authenticate],
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1 },
          },
        },
        body: {
          type: 'object',
          required: ['note'],
          additionalProperties: false,
          properties: {
            note: { type: 'string', nullable: true, maxLength: 2000 },
            tagId: { type: 'string', nullable: true, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { id } = request.params as { id: string };
      if (!parseUuidParam(id)) {
        return badRequest(reply, 'Ungültige Karten-ID.');
      }

      const [existing] = await db
        .select()
        .from(behaviorCards)
        .where(eq(behaviorCards.id, id))
        .limit(1);
      if (!existing) return reply.status(404).send({ error: 'Karte nicht gefunden' });
      if (existing.revokedAt) {
        return badRequest(reply, 'Eine zurückgezogene Karte kann nicht mehr bearbeitet werden.');
      }

      const access = await getClassAccess(user, existing.classId);
      if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });

      const { isIssuer, allowed } = canModifyCard(user, existing, access);
      if (!allowed) {
        return reply.status(403).send({
          error:
            'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann die Notiz dieser Karte bearbeiten.',
        });
      }

      // Note edit is a correction to an already-filed card: keep it working
      // even if the pupil has since been archived.
      const pupil = await findPupilInClass(existing.pupilId, existing.classId, { allowArchived: true });
      if (!pupil) {
        return badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');
      }

      const { note, tagId } = (request.body ?? {}) as {
        note?: string | null;
        tagId?: string | null;
      };
      const cleanNote = note?.trim() || null;
      if (cleanNote && cleanNote.length > 2000) {
        return badRequest(reply, 'Die Begründung ist zu lang.');
      }

      let nextTagId: string | null = existing.tagId ?? null;
      let nextTagLabel: string | null | undefined;
      if (tagId !== undefined) {
        if (tagId === null || tagId.trim() === '') {
          nextTagId = null;
          nextTagLabel = null;
        } else {
          const validation = await validateBehaviorTag(tagId, existing.cardType, {
            allowInactiveId: existing.tagId ?? null,
          });
          if (!validation.ok) {
            return badRequest(reply, validation.error);
          }
          nextTagId = validation.tag.id;
          nextTagLabel = validation.tag.label;
        }
      }

      if (existing.cardType === 'red' && !cleanNote && !nextTagId) {
        return badRequest(
          reply,
          'Für eine Rote Karte (Rangverlust) ist ein Verhaltenstag oder eine Begründung / Vorfallsbeschreibung zwingend erforderlich',
        );
      }

      if ((existing.note ?? null) === cleanNote && (existing.tagId ?? null) === nextTagId) {
        return reply.send({ success: true, card: existing });
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(behaviorCards)
          .set({ note: cleanNote, tagId: nextTagId })
          .where(and(eq(behaviorCards.id, id), isNull(behaviorCards.revokedAt)))
          .returning();

        if (!row) return null;

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'CARD_NOTE_UPDATED',
          entity: 'pupil',
          entityId: String(existing.pupilId),
          payload: {
            cardId: id,
            classId: existing.classId,
            cardType: existing.cardType,
            previousNote: existing.note ?? null,
            note: cleanNote,
            previousTagId: existing.tagId ?? null,
            tagId: nextTagId,
            wasIssuer: isIssuer,
          },
        });

        return row;
      });

      if (!updated) {
        return badRequest(reply, 'Diese Karte wurde soeben zurückgezogen.');
      }

      const responseCard =
        nextTagLabel !== undefined ? { ...updated, tagLabel: nextTagLabel } : updated;

      broadcastToClass(existing.classId, { type: 'CARD_NOTE_UPDATED', card: responseCard });

      return reply.send({ success: true, card: responseCard });
    },
  );

  /**
   * POST /api/cards/:id/revoke — withdraw a card.
   *
   * Restricted to the issuing teacher, the homeroom heads of that class and the
   * school administration. Previously any authenticated user could withdraw any
   * card, including another teacher's justified red card.
   */
  fastify.post('/:id/revoke', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    if (!assertPasswordCurrent(user, reply)) return;

    const { id } = request.params as { id: string };
    if (!parseUuidParam(id)) {
      return badRequest(reply, 'Ungültige Karten-ID.');
    }

    const idempotencyKey = extractIdempotencyKey(request);
    if (idempotencyKey) {
      const cached = await lookupIdempotentResponse(user.id, idempotencyKey);
      if (cached) {
        return reply.status(cached.statusCode).send(cached.body);
      }
    }

    const [existing] = await db.select().from(behaviorCards).where(eq(behaviorCards.id, id)).limit(1);
    if (!existing) return reply.status(404).send({ error: 'Karte nicht gefunden' });

    const access = await getClassAccess(user, existing.classId);
    const { isIssuer, allowed: mayRevoke } = canModifyCard(user, existing, access);

    if (existing.revokedAt) {
      if (idempotencyKey) {
        if (!mayRevoke) {
          return reply.status(403).send({
            error: 'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karte zurückziehen.',
          });
        }
        const replayBody = { success: true, card: existing, idempotentReplay: true };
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
      return badRequest(reply, 'Diese Karte wurde bereits zurückgezogen.');
    }

    if (!mayRevoke) {
      return reply.status(403).send({
        error: 'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karte zurückziehen.',
      });
    }

    const revoked = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(behaviorCards)
        .set({ revokedAt: new Date(), revokedBy: safeTeacherId(user.teacherId) })
        .where(and(eq(behaviorCards.id, id), isNull(behaviorCards.revokedAt)))
        .returning();

      if (!row) return null;

      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(user.teacherId),
        action: 'CARD_REVOKED',
        entity: 'pupil',
        entityId: String(existing.pupilId),
        payload: { cardId: id, cardType: existing.cardType, wasIssuer: isIssuer },
      });

      return row;
    });

    if (!revoked) {
      return badRequest(reply, 'Diese Karte wurde soeben von jemand anderem zurückgezogen.');
    }

    broadcastToClass(existing.classId, {
      type: 'CARD_REVOKED',
      cardId: id,
      pupilId: existing.pupilId,
    });

    if (existing.cardType === 'yellow' || existing.cardType === 'red') {
      // WebUntis has no verified delete endpoint for class-register entries.
      // Write a compensating "[Korrektur]" entry so the official record shows
      // that the SMILE card was withdrawn instead of leaving it unopposed.
      queueWebUntisClassregCorrection({
        pupilId: existing.pupilId,
        classId: existing.classId,
        type: existing.cardType,
        note: existing.note,
        occurredAt: existing.createdAt,
        teacherUserId: user.id,
        sourceId: existing.id,
      });
    }

    if (existing.cardType === 'red' || existing.cardType === 'yellow') {
      queueRedCardRankChange({
        pupilId: existing.pupilId,
        classId: existing.classId,
        actorTeacherId: user.teacherId ?? null,
        direction: 'revoked',
        cardType: existing.cardType,
        cardId: existing.id,
        cardCreatedAt: existing.createdAt,
        source:
          existing.cardType === 'red'
            ? 'Rote Karte'
            : `${config.yellowCardRankLossThreshold} Gelbe Karten`,
        note: existing.note,
      });
    }

    const responseBody = { success: true, card: revoked };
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
   * GET /api/cards/alerts — yellow-card threshold alerts.
   *
   * Scoped to the caller's classes. This used to return school-wide counts to any
   * authenticated teacher.
   */
  fastify.get('/alerts', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);

    const global = await getGlobalAccess(user);
    if (global.classIds !== null && global.classIds.length === 0) {
      return reply.send([]);
    }

    const since = new Date();
    since.setDate(since.getDate() - config.yellowCardAlertWindowDays);

    const rows = await getPool().query(
      `SELECT bc.pupil_id,
              p.full_name AS pupil_name,
              sc.id       AS class_id,
              sc.name     AS class_name,
              COUNT(bc.id)::int AS yellow_count
         FROM behavior_cards bc
         JOIN pupils p        ON p.id  = bc.pupil_id
         JOIN school_classes sc ON sc.id = bc.class_id
        WHERE bc.card_type = 'yellow'
          AND bc.revoked_at IS NULL
          AND bc.created_at >= $1
          AND ($2::int[] IS NULL OR sc.id = ANY($2::int[]))
        GROUP BY bc.pupil_id, p.full_name, sc.id, sc.name
       HAVING COUNT(bc.id) >= $3
        ORDER BY yellow_count DESC`,
      [since, global.classIds, config.yellowCardAlertThreshold],
    );

    return reply.send(rows.rows);
  });

  /**
   * GET /api/cards/class/:classId — active cards for a class.
   *
   * LEFT JOIN on teachers so cards filed by an account without a teacher id (the
   * administrator) are still returned. The previous INNER JOIN silently dropped them.
   */
  fastify.get('/class/:classId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    const { classId } = request.params as { classId: string };
    const cid = parseIdParam(classId, 'classId');
    if (!cid) return badRequest(reply, 'Ungültige Klassen-ID.');

    const access = await getClassAccess(user, cid);
    if (!access.exists) return reply.status(404).send({ error: 'Klasse nicht gefunden' });
    if (!access.canRead) {
      return reply.status(403).send({ error: 'Keine Zugriffsberechtigung für diese Klasse' });
    }

    const rows = await getPool().query(
      `SELECT bc.id,
              bc.pupil_id,
              bc.class_id,
              bc.teacher_id,
              t.short_name AS teacher_short,
              COALESCE(t.full_name, 'Schulleitung') AS teacher_name,
              bc.card_type,
              bc.tag_id,
              bt.label AS tag_label,
              bc.note,
              bc.created_at,
              bc.revoked_at
         FROM behavior_cards bc
         LEFT JOIN teachers t ON t.id = bc.teacher_id
         LEFT JOIN behavior_tags bt ON bt.id = bc.tag_id
        WHERE bc.class_id = $1
          AND bc.revoked_at IS NULL
        ORDER BY bc.created_at DESC`,
      [cid],
    );

    return reply.send(rows.rows);
  });

  /** GET /api/cards/pupil/:pupilId — full card history for one pupil. */
  fastify.get('/pupil/:pupilId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const user = requireAuth(request);
    const { pupilId } = request.params as { pupilId: string };
    const pid = parseIdParam(pupilId, 'pupilId');
    if (!pid) return badRequest(reply, 'Ungültige Schüler-ID.');

    const pupil = await getPupil(pid);
    if (!pupil) return reply.status(404).send({ error: 'Schüler nicht gefunden' });

    const access = await getClassAccess(user, pupil.classId);
    if (!access.canRead) {
      return reply.status(403).send({ error: 'Keine Zugriffsberechtigung für diese Klasse' });
    }

    const cards = await db
      .select({
        id: behaviorCards.id,
        cardType: behaviorCards.cardType,
        tagId: behaviorCards.tagId,
        tagLabel: behaviorTags.label,
        note: behaviorCards.note,
        createdAt: behaviorCards.createdAt,
        revokedAt: behaviorCards.revokedAt,
        teacherId: behaviorCards.teacherId,
      })
      .from(behaviorCards)
      .leftJoin(behaviorTags, eq(behaviorTags.id, behaviorCards.tagId))
      .where(eq(behaviorCards.pupilId, pid))
      .orderBy(desc(behaviorCards.createdAt));

    return reply.send(cards);
  });
};
