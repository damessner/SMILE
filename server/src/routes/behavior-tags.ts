import type { FastifyPluginAsync } from 'fastify';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { auditLogs, behaviorTags } from '../db/schema.js';
import {
  assertPasswordCurrent,
  badRequest,
  forbid,
  isSchoolLeader,
  parseUuidParam,
  requireAuth,
  safeTeacherId,
  type AuthUser,
} from '../lib/guards.js';
import { BEHAVIOR_TAG_TARGET_TYPES, type BehaviorTagTargetType } from '../lib/behavior-tags.js';

const TARGET_TYPE_ENUM = [...BEHAVIOR_TAG_TARGET_TYPES];

async function canManageBehaviorTags(user: AuthUser): Promise<boolean> {
  if (user.viewAs === true) return false;
  if (user.role === 'admin' || user.role === 'head_teacher') return true;
  return isSchoolLeader(user);
}

export const behaviorTagRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/behavior-tags — list school-wide preset behavior tags.
   *
   * Staff only. Active tags are returned by default; administrators and head
   * teachers can pass `includeInactive=true` to also view soft-archived tags.
   */
  fastify.get(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            targetType: { enum: TARGET_TYPE_ENUM },
            includeInactive: { enum: ['true', 'false'] },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (user.role === 'pupil') {
        return forbid(reply, 'Verhaltenstags sind nur für Lehrkräfte freigegeben.');
      }

      const { targetType, includeInactive } = (request.query ?? {}) as {
        targetType?: BehaviorTagTargetType;
        includeInactive?: 'true' | 'false';
      };

      const wantsInactive = includeInactive === 'true';
      const allowInactive = wantsInactive && (await canManageBehaviorTags(user));

      const conditions = [];
      if (targetType) {
        conditions.push(eq(behaviorTags.targetType, targetType));
      }
      if (!allowInactive) {
        conditions.push(eq(behaviorTags.isActive, true));
      }

      const rows = await db
        .select({
          id: behaviorTags.id,
          targetType: behaviorTags.targetType,
          label: behaviorTags.label,
          isActive: behaviorTags.isActive,
          sortOrder: behaviorTags.sortOrder,
          createdAt: behaviorTags.createdAt,
          updatedAt: behaviorTags.updatedAt,
        })
        .from(behaviorTags)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(
          asc(behaviorTags.targetType),
          asc(behaviorTags.sortOrder),
          asc(behaviorTags.label),
        );

      return reply.send({ tags: rows });
    },
  );

  /**
   * POST /api/behavior-tags — create a new school-wide preset tag.
   * Restricted to administrators and head teachers.
   */
  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['targetType', 'label'],
          additionalProperties: false,
          properties: {
            targetType: { enum: TARGET_TYPE_ENUM },
            label: { type: 'string', minLength: 1, maxLength: 80 },
            sortOrder: { type: 'integer', minimum: 0, maximum: 10000 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;
      if (!(await canManageBehaviorTags(user))) {
        return forbid(
          reply,
          'Nur Schulleitung, Klassenvorstände (head_teacher) oder Administration dürfen Verhaltenstags verwalten.',
        );
      }

      const { targetType, label, sortOrder } = (request.body ?? {}) as {
        targetType: BehaviorTagTargetType;
        label: string;
        sortOrder?: number;
      };

      const cleanLabel = label.trim();
      if (!cleanLabel) {
        return badRequest(reply, 'Die Bezeichnung des Verhaltenstags darf nicht leer sein.');
      }

      const created = await db.transaction(async (tx) => {
        let nextOrder = sortOrder;
        if (nextOrder === undefined) {
          const [maxRow] = await tx
            .select({ maxOrder: sql<number>`coalesce(max(${behaviorTags.sortOrder}), -1)::int` })
            .from(behaviorTags)
            .where(eq(behaviorTags.targetType, targetType));
          nextOrder = (maxRow?.maxOrder ?? -1) + 1;
        }

        const [row] = await tx
          .insert(behaviorTags)
          .values({
            targetType,
            label: cleanLabel,
            isActive: true,
            sortOrder: nextOrder,
          })
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'BEHAVIOR_TAG_CREATED',
          entity: 'behavior_tag',
          entityId: row.id,
          payload: { targetType, label: cleanLabel, sortOrder: nextOrder },
        });

        return row;
      });

      return reply.status(201).send({ tag: created });
    },
  );

  /**
   * PUT /api/behavior-tags/:id — rename, reorder, or reactivate/deactivate a tag.
   */
  fastify.put(
    '/:id',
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
          additionalProperties: false,
          properties: {
            label: { type: 'string', minLength: 1, maxLength: 80 },
            isActive: { type: 'boolean' },
            sortOrder: { type: 'integer', minimum: 0, maximum: 10000 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;
      if (!(await canManageBehaviorTags(user))) {
        return forbid(
          reply,
          'Nur Schulleitung, Klassenvorstände (head_teacher) oder Administration dürfen Verhaltenstags verwalten.',
        );
      }

      const { id } = request.params as { id: string };
      if (!parseUuidParam(id)) {
        return badRequest(reply, 'Ungültige Verhaltens-Tag-ID.');
      }

      const [existing] = await db
        .select()
        .from(behaviorTags)
        .where(eq(behaviorTags.id, id))
        .limit(1);
      if (!existing) {
        return reply.status(404).send({ error: 'Verhaltens-Tag nicht gefunden.' });
      }

      const { label, isActive, sortOrder } = (request.body ?? {}) as {
        label?: string;
        isActive?: boolean;
        sortOrder?: number;
      };

      const updates: Partial<typeof behaviorTags.$inferInsert> = {};
      if (label !== undefined) {
        const cleanLabel = label.trim();
        if (!cleanLabel) {
          return badRequest(reply, 'Die Bezeichnung des Verhaltenstags darf nicht leer sein.');
        }
        updates.label = cleanLabel;
      }
      if (isActive !== undefined) {
        updates.isActive = isActive;
      }
      if (sortOrder !== undefined) {
        updates.sortOrder = sortOrder;
      }

      if (Object.keys(updates).length === 0) {
        return badRequest(reply, 'Keine Änderung übermittelt.');
      }
      updates.updatedAt = new Date();

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(behaviorTags)
          .set(updates)
          .where(eq(behaviorTags.id, id))
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'BEHAVIOR_TAG_UPDATED',
          entity: 'behavior_tag',
          entityId: id,
          payload: {
            previous: {
              label: existing.label,
              isActive: existing.isActive,
              sortOrder: existing.sortOrder,
            },
            updated: {
              label: row.label,
              isActive: row.isActive,
              sortOrder: row.sortOrder,
            },
          },
        });

        return row;
      });

      return reply.send({ tag: updated });
    },
  );

  /**
   * POST /api/behavior-tags/reorder — persist the display order of tags for one target type.
   */
  fastify.post(
    '/reorder',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['targetType', 'orderedIds'],
          additionalProperties: false,
          properties: {
            targetType: { enum: TARGET_TYPE_ENUM },
            orderedIds: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: { type: 'string', minLength: 1, maxLength: 64 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;
      if (!(await canManageBehaviorTags(user))) {
        return forbid(
          reply,
          'Nur Schulleitung, Klassenvorstände (head_teacher) oder Administration dürfen Verhaltenstags verwalten.',
        );
      }

      const { targetType, orderedIds } = (request.body ?? {}) as {
        targetType: BehaviorTagTargetType;
        orderedIds: string[];
      };

      const uniqueIds = new Set<string>();
      for (const id of orderedIds) {
        if (!parseUuidParam(id)) {
          return badRequest(reply, 'Ungültige Verhaltens-Tag-ID in der Reihenfolge.');
        }
        if (uniqueIds.has(id)) {
          return badRequest(reply, 'Doppelte Verhaltens-Tag-ID in der Reihenfolge.');
        }
        uniqueIds.add(id);
      }

      await db.transaction(async (tx) => {
        const now = new Date();
        for (let i = 0; i < orderedIds.length; i++) {
          await tx
            .update(behaviorTags)
            .set({ sortOrder: i, updatedAt: now })
            .where(
              and(eq(behaviorTags.id, orderedIds[i]!), eq(behaviorTags.targetType, targetType)),
            );
        }

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'BEHAVIOR_TAG_REORDERED',
          entity: 'behavior_tag',
          entityId: targetType,
          payload: { targetType, orderedIds },
        });
      });

      const updated = await db
        .select({
          id: behaviorTags.id,
          targetType: behaviorTags.targetType,
          label: behaviorTags.label,
          isActive: behaviorTags.isActive,
          sortOrder: behaviorTags.sortOrder,
        })
        .from(behaviorTags)
        .where(eq(behaviorTags.targetType, targetType))
        .orderBy(asc(behaviorTags.sortOrder), asc(behaviorTags.label));

      return reply.send({ success: true, tags: updated });
    },
  );

  /**
   * DELETE /api/behavior-tags/:id — soft-archive a tag (`is_active = false`).
   *
   * Never deletes the database row so historical cards, timeouts, and stage
   * actions keep their foreign-key reference and display label.
   */
  fastify.delete(
    '/:id',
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
      },
    },
    async (request, reply) => {
      const user = requireAuth(request);
      if (!assertPasswordCurrent(user, reply)) return;
      if (!(await canManageBehaviorTags(user))) {
        return forbid(
          reply,
          'Nur Schulleitung, Klassenvorstände (head_teacher) oder Administration dürfen Verhaltenstags verwalten.',
        );
      }

      const { id } = request.params as { id: string };
      if (!parseUuidParam(id)) {
        return badRequest(reply, 'Ungültige Verhaltens-Tag-ID.');
      }

      const [existing] = await db
        .select()
        .from(behaviorTags)
        .where(eq(behaviorTags.id, id))
        .limit(1);
      if (!existing) {
        return reply.status(404).send({ error: 'Verhaltens-Tag nicht gefunden.' });
      }

      const archived = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(behaviorTags)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(behaviorTags.id, id))
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'BEHAVIOR_TAG_ARCHIVED',
          entity: 'behavior_tag',
          entityId: id,
          payload: { targetType: existing.targetType, label: existing.label },
        });

        return row;
      });

      return reply.send({ success: true, tag: archived });
    },
  );
};
