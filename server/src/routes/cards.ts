import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { db, getPool } from '../db/index.js';
import { auditLogs, behaviorCards, behaviorTags } from '../db/schema.js';
import { combineTagAndNote, validateBehaviorTag } from '../lib/behavior-tags.js';
import { resolveRetroactiveOccurrence } from '../lib/retroactive-timeout.js';
import { config } from '../config.js';
import {
  assertPasswordCurrent,
  badRequest,
  findPupilInClass,
  findPupilsInClasses,
  getClassAccess,
  getClassAccessMap,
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
import { queueRedCardRankChange, queueRedCardRankChanges } from '../lib/teams.js';
import {
  queueClassEventNotification,
  queueClassEventNotifications,
} from '../lib/notification-events.js';
import {
  queueWebUntisClassregEvent,
  queueWebUntisClassregEvents,
  reconcileWebUntisClassregDeletion,
} from '../lib/webuntis/sync.js';
import { loadWebUntisActorSyncConfig } from '../lib/webuntis/actor-sync.js';
import {
  computeIdempotencyRequestHash,
  extractIdempotencyKey,
  lookupIdempotentResponse,
  sendIdempotencyConflict,
  storeIdempotentResponse,
} from '../lib/idempotency.js';

const CARD_TYPES = new Set(['green', 'yellow', 'red']);
const MAX_BULK_CARD_BATCH = 60;
const MAX_CARD_NOTE_LENGTH = 2000;

type CardType = 'green' | 'yellow' | 'red';
type BulkCardType = 'green' | 'yellow';
type AuthUser = ReturnType<typeof requireAuth>;
type ClassAccess = Awaited<ReturnType<typeof getClassAccess>>;

interface ValidatedIssuanceTarget {
  pupilId: number;
  classId: number;
  pupilName: string;
  crossClass: boolean;
}

interface RevocableCard {
  id: string;
  pupilId: number;
  classId: number;
  teacherId: number;
  cardType: string;
  note: string | null;
  createdAt: Date;
}

class RevokeConflictError extends Error {
  constructor() {
    super('Card revoke conflict');
    this.name = 'RevokeConflictError';
  }
}

function canModifyCard(
  user: AuthUser,
  card: { teacherId: number },
  access: ClassAccess,
): { isIssuer: boolean; allowed: boolean } {
  // A pupil-role account linked to the issuing teacher row must not inherit
  // issuer rights (fail-closed, same rule as getClassAccess).
  const isIssuer =
    user.role !== 'pupil' && user.teacherId != null && card.teacherId === user.teacherId;
  return {
    isIssuer,
    allowed: isIssuer || access.isKv || access.isHeadmaster || access.isAdmin,
  };
}

function normalizeCardNote(
  note: string | null | undefined,
  reply: FastifyReply,
): { note: string | null } | null {
  const cleanNote = note?.trim() || null;
  if (cleanNote && cleanNote.length > MAX_CARD_NOTE_LENGTH) {
    badRequest(reply, 'Die Begründung ist zu lang.');
    return null;
  }
  return { note: cleanNote };
}

function resolveCardOccurrence(
  retroactive: boolean | undefined,
  retroactiveDate: string | undefined,
  retroactivePeriod: number | undefined,
  reply: FastifyReply,
):
  | { ok: true; occurredAt: Date | null; meta: { date: string; period: number } | null }
  | { ok: false } {
  if (!retroactive) {
    return { ok: true, occurredAt: null, meta: null };
  }
  if (!retroactiveDate || !retroactivePeriod) {
    badRequest(reply, 'Für eine Stundenzuordnung sind Datum und Stunde erforderlich.');
    return { ok: false };
  }
  const resolved = resolveRetroactiveOccurrence(
    retroactiveDate,
    retroactivePeriod,
    new Date(),
    config.retroactiveTimeoutMaxDays,
    { allowCurrentPeriod: true, entityLabel: 'Karten' },
  );
  if (!resolved.ok) {
    badRequest(reply, resolved.error);
    return { ok: false };
  }
  return {
    ok: true,
    occurredAt: resolved.occurrence.occurredAt,
    meta: { date: retroactiveDate, period: resolved.occurrence.period },
  };
}

function requirePersistedTeacherActor(user: AuthUser, reply: FastifyReply): number | null {
  // Bound to a local so the `is number` narrowing survives into transaction
  // callbacks. `behavior_cards.teacher_id` is a NOT NULL foreign key.
  const actorId = user.teacherId;
  if (!hasPersistedTeacherActor(actorId)) {
    reply.status(503).send({
      error:
        'Das Ausstellen einer Karte ist nicht verfügbar, weil Ihrem Konto kein Lehrkraftdatensatz zugeordnet ist.',
      code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
    });
    return null;
  }
  return actorId;
}

function rankChangeSource(cardType: 'yellow' | 'red'): string {
  return cardType === 'red' ? 'Rote Karte' : `${config.yellowCardRankLossThreshold} Gelbe Karten`;
}

function groupByClass<T extends { classId: number }>(rows: T[]): Map<number, T[]> {
  const grouped = new Map<number, T[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.classId) ?? [];
    bucket.push(row);
    grouped.set(row.classId, bucket);
  }
  return grouped;
}

async function validateIssuanceTargets(
  user: AuthUser,
  items: Array<{ pupilId: number; classId: number }>,
  reply: FastifyReply,
  options: { bulk?: boolean } = {},
): Promise<ValidatedIssuanceTarget[] | null> {
  const uniqueClassIds = Array.from(new Set(items.map((item) => item.classId)));
  const accessByClassId = options.bulk
    ? await getClassAccessMap(user, uniqueClassIds)
    : new Map<number, ClassAccess>(
        await Promise.all(
          uniqueClassIds.map(async (cid) => [cid, await getClassAccess(user, cid)] as const),
        ),
      );

  for (const cid of uniqueClassIds) {
    const access = accessByClassId.get(cid);
    if (!access?.exists) {
      reply.status(404).send({ error: 'Klasse nicht gefunden' });
      return null;
    }
    // A teacher outside the class may act under the school-wide behaviour policy
    // (supervision, break duty, "Alle Klassen"); cross-class writes are audited below.
    if (!access.canRecord && !mayRecordBehaviourSchoolWide(user, config.behaviourSchoolWide)) {
      reply.status(403).send({
        error: 'Sie unterrichten diese Klasse nicht und dürfen dort keine Karten vergeben.',
      });
      return null;
    }
  }

  const pupilsById = options.bulk ? await findPupilsInClasses(items) : null;
  const targets: ValidatedIssuanceTarget[] = [];
  for (const item of items) {
    const pupil = pupilsById
      ? pupilsById.get(item.pupilId)
      : await findPupilInClass(item.pupilId, item.classId);
    if (!pupil || pupil.classId !== item.classId) {
      badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');
      return null;
    }
    const access = accessByClassId.get(item.classId);
    targets.push({
      pupilId: item.pupilId,
      classId: item.classId,
      pupilName: pupil.fullName,
      crossClass: !access?.canRecord,
    });
  }
  return targets;
}

async function insertIssuedCardsWithAudits(params: {
  targets: ValidatedIssuanceTarget[];
  cardType: CardType;
  actorId: number;
  userTeacherId: number | null | undefined;
  note: string | null;
  bulk?: boolean;
  includeTagFields?: boolean;
  tag?: { id: string; label: string } | null;
  occurredAt?: Date | null;
  retroactiveMeta?: { date: string; period: number } | null;
}) {
  const {
    targets,
    cardType,
    actorId,
    userTeacherId,
    note,
    bulk,
    includeTagFields,
    tag,
    occurredAt,
    retroactiveMeta,
  } = params;
  const cardRows = targets.map((t) => ({
    pupilId: t.pupilId,
    classId: t.classId,
    teacherId: actorId,
    cardType,
    ...(includeTagFields ? { tagId: tag?.id ?? null } : {}),
    note,
    ...(occurredAt ? { createdAt: occurredAt } : {}),
  }));

  return db.transaction(async (tx) => {
    const [firstCardRow] = cardRows;
    const inserted =
      cardRows.length === 1 && firstCardRow
        ? await tx.insert(behaviorCards).values(firstCardRow).returning()
        : await tx.insert(behaviorCards).values(cardRows).returning();

    const [firstTarget] = targets;
    if (cardType === 'red' && firstTarget) {
      await tx.insert(auditLogs).values({
        actorId: safeTeacherId(userTeacherId),
        action: 'RED_CARD_ISSUED',
        entity: 'pupil',
        entityId: String(firstTarget.pupilId),
        payload: {
          classId: firstTarget.classId,
          tagId: tag?.id ?? null,
          tagLabel: tag?.label ?? null,
          note,
          reason: 'Instant rank loss',
          ...(retroactiveMeta
            ? { retroactive: true, date: retroactiveMeta.date, period: retroactiveMeta.period }
            : {}),
        },
      });
    }

    const crossClassAudits = targets
      .filter((t) => t.crossClass)
      .map((t) => ({
        actorId: safeTeacherId(userTeacherId),
        action: 'CROSS_CLASS_BEHAVIOUR_CARD',
        entity: 'pupil',
        entityId: String(t.pupilId),
        payload: {
          classId: t.classId,
          cardType,
          ...(includeTagFields ? { tagId: tag?.id ?? null, tagLabel: tag?.label ?? null } : {}),
          note,
          ...(bulk ? { bulk: true } : {}),
          ...(retroactiveMeta
            ? { retroactive: true, date: retroactiveMeta.date, period: retroactiveMeta.period }
            : {}),
        },
      }));

    const [firstAudit] = crossClassAudits;
    if (crossClassAudits.length === 1 && firstAudit) {
      await tx.insert(auditLogs).values(firstAudit);
    } else if (crossClassAudits.length > 1) {
      await tx.insert(auditLogs).values(crossClassAudits);
    }

    return inserted;
  });
}

async function findYellowAlertPupilIds(pupilIds: number[]): Promise<number[]> {
  if (pupilIds.length === 0) return [];
  const since = new Date();
  since.setDate(since.getDate() - config.yellowCardAlertWindowDays);
  const counts = await db
    .select({ pupilId: behaviorCards.pupilId, count: sql<number>`count(*)::int` })
    .from(behaviorCards)
    .where(
      and(
        inArray(behaviorCards.pupilId, pupilIds),
        eq(behaviorCards.cardType, 'yellow'),
        isNull(behaviorCards.revokedAt),
        gte(behaviorCards.createdAt, since),
      ),
    )
    .groupBy(behaviorCards.pupilId);

  return counts
    .filter((row) => (row.count ?? 0) >= config.yellowCardAlertThreshold)
    .map((row) => row.pupilId);
}

function queueIssuedCardSyncs(
  cards: Array<{ id: string; pupilId: number; classId: number; createdAt?: Date }>,
  cardType: CardType,
  pupilNameById: Map<number, string>,
  actorId: number,
  teacherUserId: string,
  note: string | null,
  options: {
    bulk?: boolean;
    autoSyncWebUntis?: boolean;
    teacherShort?: string | null;
    occurredAt?: Date | null;
  } = {},
) {
  const buildWebUntisPayload = (card: {
    id: string;
    pupilId: number;
    classId: number;
    createdAt?: Date;
  }) => ({
    pupilId: card.pupilId,
    classId: card.classId,
    type: cardType,
    note,
    ...((options.occurredAt ?? card.createdAt)
      ? { occurredAt: options.occurredAt ?? card.createdAt }
      : {}),
    teacherUserId,
    teacherId: actorId,
    teacherShort: options.teacherShort ?? null,
    pupilName: pupilNameById.get(card.pupilId) ?? null,
    allowServiceAccountFallback: true,
    sourceId: card.id,
  });

  if (options.bulk) {
    queueClassEventNotifications(
      cards.map((card) => ({
        type: cardType,
        classId: card.classId,
        pupilName: pupilNameById.get(card.pupilId) ?? '',
        teacherId: actorId,
        note,
      })),
    );
    if (options.autoSyncWebUntis && cards.length > 0) {
      queueWebUntisClassregEvents(cards.map(buildWebUntisPayload));
    }
    const disciplinary = cardType === 'yellow' || cardType === 'red' ? cards : [];
    if (disciplinary.length > 0 && (cardType === 'yellow' || cardType === 'red')) {
      queueRedCardRankChanges(
        disciplinary.map((card) => ({
          pupilId: card.pupilId,
          classId: card.classId,
          actorTeacherId: actorId,
          direction: 'issued' as const,
          cardType,
          cardId: card.id,
          source: rankChangeSource(cardType),
          note,
        })),
      );
    }
    return;
  }

  for (const card of cards) {
    queueClassEventNotification({
      type: cardType,
      classId: card.classId,
      pupilName: pupilNameById.get(card.pupilId) ?? '',
      teacherId: actorId,
      note,
    });

    if (options.autoSyncWebUntis) {
      queueWebUntisClassregEvent(buildWebUntisPayload(card));
    }

    if (cardType === 'yellow' || cardType === 'red') {
      queueRedCardRankChange({
        pupilId: card.pupilId,
        classId: card.classId,
        actorTeacherId: actorId,
        direction: 'issued',
        cardType,
        cardId: card.id,
        source: rankChangeSource(cardType),
        note,
      });
    }
  }
}

async function authorizeCardRevocation(
  user: AuthUser,
  cards: Array<{ id: string; classId: number; teacherId: number }>,
  forbiddenError: string,
  reply: FastifyReply,
  options: { bulk?: boolean } = {},
): Promise<Map<string, boolean> | null> {
  const uniqueClassIds = Array.from(new Set(cards.map((card) => card.classId)));
  const accessByClassId = options.bulk
    ? await getClassAccessMap(user, uniqueClassIds)
    : new Map<number, ClassAccess>(
        await Promise.all(
          uniqueClassIds.map(async (cid) => [cid, await getClassAccess(user, cid)] as const),
        ),
      );

  const isIssuerByCardId = new Map<string, boolean>();
  for (const card of cards) {
    const access = accessByClassId.get(card.classId);
    if (!access) {
      reply.status(403).send({ error: forbiddenError });
      return null;
    }
    const { isIssuer, allowed } = canModifyCard(user, card, access);
    if (!allowed) {
      reply.status(403).send({ error: forbiddenError });
      return null;
    }
    isIssuerByCardId.set(card.id, isIssuer);
  }
  return isIssuerByCardId;
}

async function revokeCardsWithAudits(
  cardIds: string[],
  userTeacherId: number | null | undefined,
  isIssuerByCardId: Map<string, boolean>,
  options: { bulk?: boolean; conflictError: string },
  reply: FastifyReply,
) {
  try {
    return await db.transaction(async (tx) => {
      const [singleCardId] = cardIds;
      const idCondition =
        cardIds.length === 1 && singleCardId
          ? eq(behaviorCards.id, singleCardId)
          : inArray(behaviorCards.id, cardIds);
      const rows = await tx
        .update(behaviorCards)
        .set({ revokedAt: new Date(), revokedBy: safeTeacherId(userTeacherId) })
        .where(and(idCondition, isNull(behaviorCards.revokedAt)))
        .returning();

      if (rows.length !== cardIds.length) {
        throw new RevokeConflictError();
      }

      const auditRows = rows.map((row) => ({
        actorId: safeTeacherId(userTeacherId),
        action: 'CARD_REVOKED',
        entity: 'pupil',
        entityId: String(row.pupilId),
        payload: {
          cardId: row.id,
          cardType: row.cardType,
          wasIssuer: isIssuerByCardId.get(row.id) ?? false,
          ...(options.bulk ? { bulk: true } : {}),
        },
      }));

      const [firstAudit] = auditRows;
      if (auditRows.length === 1 && firstAudit) {
        await tx.insert(auditLogs).values(firstAudit);
      } else if (auditRows.length > 1) {
        await tx.insert(auditLogs).values(auditRows);
      }

      return rows;
    });
  } catch (err) {
    if (err instanceof RevokeConflictError) {
      badRequest(reply, options.conflictError);
      return null;
    }
    throw err;
  }
}

async function queueRevokedCardSyncs(
  cards: RevocableCard[],
  user: AuthUser,
  options: { bulk?: boolean } = {},
) {
  const cardSyncable = cards.filter(
    (row): row is RevocableCard & { cardType: 'green' | 'yellow' | 'red' } =>
      row.cardType === 'green' || row.cardType === 'yellow' || row.cardType === 'red',
  );
  const teacherShort =
    user.teacherId != null
      ? (await loadWebUntisActorSyncConfig(user.id, user.teacherId)).teacherShort
      : null;

  await Promise.all(
    cardSyncable.map((row) =>
      reconcileWebUntisClassregDeletion(
        {
          pupilId: row.pupilId,
          classId: row.classId,
          type: row.cardType,
          note: row.note,
          occurredAt: row.createdAt,
          teacherUserId: user.id,
          teacherId: user.teacherId ?? null,
          teacherShort,
          allowServiceAccountFallback: true,
          sourceId: row.id,
        },
        { onlyIfUpsertExists: true },
      ),
    ),
  );

  if (options.bulk) {
    const disciplinaryRevoked = cards.filter(
      (row): row is RevocableCard & { cardType: 'yellow' | 'red' } =>
        row.cardType === 'yellow' || row.cardType === 'red',
    );
    if (disciplinaryRevoked.length > 0) {
      queueRedCardRankChanges(
        disciplinaryRevoked.map((row) => ({
          pupilId: row.pupilId,
          classId: row.classId,
          actorTeacherId: user.teacherId ?? null,
          direction: 'revoked' as const,
          cardType: row.cardType,
          cardId: row.id,
          cardCreatedAt: row.createdAt,
          source: rankChangeSource(row.cardType),
          note: row.note,
        })),
      );
    }
    return;
  }

  for (const row of cards) {
    if (row.cardType === 'yellow' || row.cardType === 'red') {
      queueRedCardRankChange({
        pupilId: row.pupilId,
        classId: row.classId,
        actorTeacherId: user.teacherId ?? null,
        direction: 'revoked',
        cardType: row.cardType,
        cardId: row.id,
        cardCreatedAt: row.createdAt,
        source: rankChangeSource(row.cardType),
        note: row.note,
      });
    }
  }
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
            retroactive: { type: 'boolean' },
            retroactiveDate: { type: 'string', maxLength: 10 },
            retroactivePeriod: { type: 'integer', minimum: 1, maximum: 10 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const {
        pupilId,
        classId,
        cardType,
        note,
        tagId,
        retroactive,
        retroactiveDate,
        retroactivePeriod,
      } = (request.body ?? {}) as {
        pupilId?: number;
        classId?: number;
        cardType?: string;
        note?: string;
        tagId?: string | null;
        retroactive?: boolean;
        retroactiveDate?: string;
        retroactivePeriod?: number;
      };

      if (!pupilId || !classId || !cardType) {
        return badRequest(reply, 'Pupil, class, and cardType are required');
      }
      if (!CARD_TYPES.has(cardType)) {
        return badRequest(reply, 'Unbekannter Kartentyp.');
      }
      const typedCard = cardType as CardType;

      const noteResult = normalizeCardNote(note, reply);
      if (!noteResult) return;
      const cleanNote = noteResult.note;
      if (!cleanNote) {
        return badRequest(
          reply,
          'Für jede Karte ist eine kurze Freitext-Begründung / Notiz erforderlich.',
        );
      }

      let selectedTag: { id: string; label: string } | null = null;
      if (tagId !== undefined && tagId !== null && tagId.trim() !== '') {
        const validation = await validateBehaviorTag(tagId, typedCard);
        if (!validation.ok) {
          return badRequest(reply, validation.error);
        }
        selectedTag = { id: validation.tag.id, label: validation.tag.label };
      }

      const occurrence = resolveCardOccurrence(
        retroactive,
        retroactiveDate,
        retroactivePeriod,
        reply,
      );
      if (!occurrence.ok) return;

      const targets = await validateIssuanceTargets(user, [{ pupilId, classId }], reply);
      if (!targets) return;
      const [target] = targets;
      if (!target) return;

      const actorId = requirePersistedTeacherActor(user, reply);
      if (actorId === null) return;

      const idempotencyKey = extractIdempotencyKey(request);
      const requestHash = idempotencyKey ? computeIdempotencyRequestHash(request.body) : null;
      if (idempotencyKey && requestHash) {
        const lookup = await lookupIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
        });
        if (lookup.status === 'conflict') {
          return sendIdempotencyConflict(reply);
        }
        if (lookup.status === 'hit') {
          return reply.status(lookup.response.statusCode).send(lookup.response.body);
        }
      }

      const combinedNote = combineTagAndNote(selectedTag?.label, cleanNote);

      const [card] = await insertIssuedCardsWithAudits({
        targets,
        cardType: typedCard,
        actorId,
        userTeacherId: user.teacherId,
        note: cleanNote,
        includeTagFields: true,
        tag: selectedTag,
        occurredAt: occurrence.occurredAt,
        retroactiveMeta: occurrence.meta,
      });
      if (!card) return reply.status(500).send({ error: 'Karte konnte nicht erstellt werden.' });

      const cardWithTag = { ...card, tagLabel: selectedTag?.label ?? null };
      const alertTriggered =
        typedCard === 'yellow' ? (await findYellowAlertPupilIds([pupilId])).length > 0 : false;
      const actorSync = await loadWebUntisActorSyncConfig(user.id, actorId);

      broadcastToClass(classId, { type: 'CARD_ISSUED', card: cardWithTag, alertTriggered });
      queueIssuedCardSyncs(
        [card],
        typedCard,
        new Map([[target.pupilId, target.pupilName]]),
        actorId,
        user.id,
        combinedNote,
        {
          autoSyncWebUntis: actorSync.autoSyncCards,
          teacherShort: actorSync.teacherShort,
          occurredAt: occurrence.occurredAt,
        },
      );

      const responseBody = { card: cardWithTag, alertTriggered };
      if (idempotencyKey && requestHash) {
        await storeIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
          statusCode: 201,
          body: responseBody,
        });
      }

      return reply.status(201).send(responseBody);
    },
  );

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
            tagId: { type: 'string', nullable: true, maxLength: 64 },
            retroactive: { type: 'boolean' },
            retroactiveDate: { type: 'string', maxLength: 10 },
            retroactivePeriod: { type: 'integer', minimum: 1, maximum: 10 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;

      const { items, cardType, note, tagId, retroactive, retroactiveDate, retroactivePeriod } =
        (request.body ?? {}) as {
          items?: Array<{ pupilId: number; classId: number }>;
          cardType?: string;
          note?: string | null;
          tagId?: string | null;
          retroactive?: boolean;
          retroactiveDate?: string;
          retroactivePeriod?: number;
        };

      if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BULK_CARD_BATCH) {
        return badRequest(
          reply,
          `Es müssen zwischen 1 und ${MAX_BULK_CARD_BATCH} Schüler*innen angegeben werden.`,
        );
      }
      if (cardType !== 'green' && cardType !== 'yellow') {
        return badRequest(reply, 'Für Sammelvergaben sind nur Grüne oder Gelbe Karten zulässig.');
      }
      const typedCard: BulkCardType = cardType;

      const seenPupilIds = new Set<number>();
      for (const item of items) {
        if (seenPupilIds.has(item.pupilId)) {
          return badRequest(
            reply,
            'Doppelte Schüler*innen in einer Sammelvergabe sind nicht zulässig.',
          );
        }
        seenPupilIds.add(item.pupilId);
      }

      const noteResult = normalizeCardNote(note, reply);
      if (!noteResult) return;
      const cleanNote = noteResult.note;
      if (!cleanNote) {
        return badRequest(
          reply,
          'Für jede Karte ist eine kurze Freitext-Begründung / Notiz erforderlich.',
        );
      }

      let selectedTag: { id: string; label: string } | null = null;
      if (tagId !== undefined && tagId !== null && tagId.trim() !== '') {
        const validation = await validateBehaviorTag(tagId, typedCard);
        if (!validation.ok) {
          return badRequest(reply, validation.error);
        }
        selectedTag = { id: validation.tag.id, label: validation.tag.label };
      }

      const occurrence = resolveCardOccurrence(
        retroactive,
        retroactiveDate,
        retroactivePeriod,
        reply,
      );
      if (!occurrence.ok) return;

      const combinedNote = combineTagAndNote(selectedTag?.label, cleanNote);

      const actorId = requirePersistedTeacherActor(user, reply);
      if (actorId === null) return;

      const validatedTargets = await validateIssuanceTargets(user, items, reply, { bulk: true });
      if (!validatedTargets) return;

      const idempotencyKey = extractIdempotencyKey(request);
      const requestHash = idempotencyKey ? computeIdempotencyRequestHash(request.body) : null;
      if (idempotencyKey && requestHash) {
        const lookup = await lookupIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
        });
        if (lookup.status === 'conflict') {
          return sendIdempotencyConflict(reply);
        }
        if (lookup.status === 'hit') {
          return reply.status(lookup.response.statusCode).send(lookup.response.body);
        }
      }

      const createdCards = await insertIssuedCardsWithAudits({
        targets: validatedTargets,
        cardType: typedCard,
        actorId,
        userTeacherId: user.teacherId,
        note: cleanNote,
        bulk: true,
        includeTagFields: true,
        tag: selectedTag,
        occurredAt: occurrence.occurredAt,
        retroactiveMeta: occurrence.meta,
      });

      const createdCardsWithTag = createdCards.map((card) => ({
        ...card,
        tagLabel: selectedTag?.label ?? null,
      }));

      const alertPupilIds =
        typedCard === 'yellow'
          ? await findYellowAlertPupilIds(validatedTargets.map((target) => target.pupilId))
          : [];
      const alertPupilSet = new Set(alertPupilIds);
      const actorSync = await loadWebUntisActorSyncConfig(user.id, actorId);

      for (const [cid, classCards] of groupByClass(createdCardsWithTag)) {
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

      queueIssuedCardSyncs(
        createdCards,
        typedCard,
        new Map(validatedTargets.map((t) => [t.pupilId, t.pupilName])),
        actorId,
        user.id,
        combinedNote,
        {
          bulk: true,
          autoSyncWebUntis: actorSync.autoSyncCards,
          teacherShort: actorSync.teacherShort,
          occurredAt: occurrence.occurredAt,
        },
      );

      const responseBody = {
        cards: createdCardsWithTag,
        alertTriggered: alertPupilIds.length > 0,
        alertPupilIds,
      };
      if (idempotencyKey && requestHash) {
        await storeIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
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
        return badRequest(
          reply,
          `Es müssen zwischen 1 und ${MAX_BULK_CARD_BATCH} Karten-IDs angegeben werden.`,
        );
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

      const isIssuerByCardId = await authorizeCardRevocation(
        user,
        existingCards,
        'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karten zurückziehen.',
        reply,
        { bulk: true },
      );
      if (!isIssuerByCardId) return;

      const idempotencyKey = extractIdempotencyKey(request);
      const requestHash = idempotencyKey ? computeIdempotencyRequestHash(request.body) : null;
      if (idempotencyKey && requestHash) {
        const lookup = await lookupIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
        });
        if (lookup.status === 'conflict') {
          return sendIdempotencyConflict(reply);
        }
        if (lookup.status === 'hit') {
          return reply.status(lookup.response.statusCode).send(lookup.response.body);
        }
      }

      if (existingCards.some((card) => Boolean(card.revokedAt))) {
        if (
          idempotencyKey &&
          requestHash &&
          existingCards.every((card) => Boolean(card.revokedAt))
        ) {
          const replayBody = {
            success: true,
            cards: existingCards,
            revokedCount: existingCards.length,
            idempotentReplay: true,
          };
          await storeIdempotentResponse({
            userId: user.id,
            idempotencyKey,
            method: request.method,
            path: request.url,
            requestHash,
            statusCode: 200,
            body: replayBody,
          });
          return reply.send(replayBody);
        }
        return badRequest(reply, 'Mindestens eine Karte wurde bereits zurückgezogen.');
      }

      const revokedRows = await revokeCardsWithAudits(
        cardIds,
        user.teacherId,
        isIssuerByCardId,
        {
          bulk: true,
          conflictError: 'Mindestens eine Karte wurde soeben von jemand anderem zurückgezogen.',
        },
        reply,
      );
      if (!revokedRows) return;

      for (const [cid, classRows] of groupByClass(revokedRows)) {
        broadcastToClass(cid, {
          type: 'CARDS_BULK_REVOKED',
          classId: cid,
          cardIds: classRows.map((r) => r.id),
          pupilIds: classRows.map((r) => r.pupilId),
        });
      }

      await queueRevokedCardSyncs(revokedRows, user, { bulk: true });

      const responseBody = { success: true, cards: revokedRows, revokedCount: revokedRows.length };
      if (idempotencyKey && requestHash) {
        await storeIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
          statusCode: 200,
          body: responseBody,
        });
      }

      return reply.send(responseBody);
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
      const pupil = await findPupilInClass(existing.pupilId, existing.classId, {
        allowArchived: true,
      });
      if (!pupil) {
        return badRequest(reply, 'Dieser Schüler gehört nicht zu dieser Klasse.');
      }

      const { note, tagId } = (request.body ?? {}) as {
        note?: string | null;
        tagId?: string | null;
      };
      const noteResult = normalizeCardNote(note, reply);
      if (!noteResult) return;
      const cleanNote = noteResult.note;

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

      if (existing.cardType !== 'cooldown' && !cleanNote) {
        return badRequest(
          reply,
          'Für jede Karte ist eine kurze Freitext-Begründung / Notiz erforderlich.',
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

    const [existing] = await db
      .select()
      .from(behaviorCards)
      .where(eq(behaviorCards.id, id))
      .limit(1);
    if (!existing) return reply.status(404).send({ error: 'Karte nicht gefunden' });

    const isIssuerByCardId = await authorizeCardRevocation(
      user,
      [existing],
      'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karte zurückziehen.',
      reply,
    );
    if (!isIssuerByCardId) return;

    const idempotencyKey = extractIdempotencyKey(request);
    const requestHash = idempotencyKey ? computeIdempotencyRequestHash(request.body) : null;
    if (idempotencyKey && requestHash) {
      const lookup = await lookupIdempotentResponse({
        userId: user.id,
        idempotencyKey,
        method: request.method,
        path: request.url,
        requestHash,
      });
      if (lookup.status === 'conflict') {
        return sendIdempotencyConflict(reply);
      }
      if (lookup.status === 'hit') {
        return reply.status(lookup.response.statusCode).send(lookup.response.body);
      }
    }

    if (existing.revokedAt) {
      if (idempotencyKey && requestHash) {
        const replayBody = { success: true, card: existing, idempotentReplay: true };
        await storeIdempotentResponse({
          userId: user.id,
          idempotencyKey,
          method: request.method,
          path: request.url,
          requestHash,
          statusCode: 200,
          body: replayBody,
        });
        return reply.send(replayBody);
      }
      return badRequest(reply, 'Diese Karte wurde bereits zurückgezogen.');
    }

    const revokedRows = await revokeCardsWithAudits(
      [id],
      user.teacherId,
      isIssuerByCardId,
      { conflictError: 'Diese Karte wurde soeben von jemand anderem zurückgezogen.' },
      reply,
    );
    if (!revokedRows) return;
    const [revoked] = revokedRows;
    if (!revoked) return;

    broadcastToClass(existing.classId, {
      type: 'CARD_REVOKED',
      cardId: id,
      pupilId: existing.pupilId,
    });

    await queueRevokedCardSyncs([revoked], user);

    const responseBody = { success: true, card: revoked };
    if (idempotencyKey && requestHash) {
      await storeIdempotentResponse({
        userId: user.id,
        idempotencyKey,
        method: request.method,
        path: request.url,
        requestHash,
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
  fastify.get(
    '/class/:classId',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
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
    },
  );

  /** GET /api/cards/pupil/:pupilId — full card history for one pupil. */
  fastify.get(
    '/pupil/:pupilId',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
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
    },
  );
};
