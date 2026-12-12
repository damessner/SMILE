import type { FastifyRequest } from 'fastify';
import { and, eq, gt, lte } from 'drizzle-orm';
import { db } from '../db/index.js';
import { idempotencyKeys } from '../db/schema.js';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_KEY_LENGTH = 128;

export interface CachedIdempotentResponse {
  statusCode: number;
  body: unknown;
}

/**
 * Extracts and validates the `Idempotency-Key` request header.
 * Returns `null` when absent or empty so non-idempotent requests incur zero overhead.
 */
export function extractIdempotencyKey(request: FastifyRequest): string | null {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH) return null;
  return trimmed;
}

/**
 * Looks up a non-expired cached response for `(userId, idempotencyKey)`.
 */
export async function lookupIdempotentResponse(
  userId: string,
  idempotencyKey: string,
): Promise<CachedIdempotentResponse | null> {
  const now = new Date();
  const [row] = await db
    .select({
      statusCode: idempotencyKeys.statusCode,
      responseBody: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, userId),
        eq(idempotencyKeys.idempotencyKey, idempotencyKey),
        gt(idempotencyKeys.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row || typeof row.statusCode !== 'number') return null;
  return {
    statusCode: row.statusCode,
    body: row.responseBody,
  };
}

/**
 * Persists a response for `(userId, idempotencyKey)` for 24 hours and opportunistically
 * prunes expired entries for that user.
 */
export async function storeIdempotentResponse(params: {
  userId: string;
  idempotencyKey: string;
  method: string;
  path: string;
  statusCode: number;
  body: unknown;
}): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

  try {
    await db
      .insert(idempotencyKeys)
      .values({
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        method: params.method.toUpperCase(),
        path: params.path,
        statusCode: params.statusCode,
        responseBody: params.body as Record<string, unknown>,
        expiresAt,
      })
      .onConflictDoNothing();

    // Opportunistic cleanup of expired keys for this user (best-effort).
    if (typeof db.delete === 'function') {
      await db
        .delete(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, params.userId), lte(idempotencyKeys.expiresAt, now)))
        .catch(() => {});
    }
  } catch {
    // Caching failure must never fail an already-committed primary write.
  }
}
