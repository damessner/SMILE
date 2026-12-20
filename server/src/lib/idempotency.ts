import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, lte } from 'drizzle-orm';
import { db } from '../db/index.js';
import { idempotencyKeys } from '../db/schema.js';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_KEY_LENGTH = 128;

export interface CachedIdempotentResponse {
  statusCode: number;
  body: unknown;
}

export type IdempotentLookupResult =
  | { status: 'miss' }
  | { status: 'hit'; response: CachedIdempotentResponse }
  | { status: 'conflict' };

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
 * Normalizes a request URL to a stable pathname without volatile query string
 * or fragment differences and without trailing slashes (except root `/`).
 */
export function normalizeIdempotencyPath(rawUrl: string): string {
  const qIndex = rawUrl.indexOf('?');
  const hIndex = rawUrl.indexOf('#');
  let cut = rawUrl.length;
  if (qIndex !== -1 && qIndex < cut) cut = qIndex;
  if (hIndex !== -1 && hIndex < cut) cut = hIndex;
  const pathname = rawUrl.slice(0, cut);
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname || '/';
}

/**
 * Deterministically serializes JSON-compatible values with sorted object keys
 * so semantically identical payloads from web, iOS, and Android clients hash
 * identically.
 */
function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

/**
 * Computes a deterministic SHA-256 hex digest of the canonicalized request payload.
 */
export function computeIdempotencyRequestHash(body: unknown): string {
  return createHash('sha256').update(canonicalizeJson(body)).digest('hex');
}

/**
 * Sends a standardized HTTP 409 conflict response when an `Idempotency-Key` is
 * reused with a different HTTP method, path, or request payload.
 */
export function sendIdempotencyConflict(reply: FastifyReply) {
  return reply.status(409).send({
    error: 'Idempotency-Key wurde bereits für eine andere Anfrage verwendet.',
    code: 'IDEMPOTENCY_KEY_CONFLICT',
  });
}

/**
 * Looks up a non-expired cached response for `(userId, idempotencyKey)` and verifies
 * that the stored `method`, normalized `path`, and `requestHash` match the current
 * request. Returns `{ status: 'conflict' }` if the key was previously used for a
 * different route or payload (or by a pre-migration row without a payload digest).
 */
export async function lookupIdempotentResponse(params: {
  userId: string;
  idempotencyKey: string;
  method: string;
  path: string;
  requestHash: string;
}): Promise<IdempotentLookupResult> {
  const now = new Date();
  const [row] = await db
    .select({
      method: idempotencyKeys.method,
      path: idempotencyKeys.path,
      requestHash: idempotencyKeys.requestHash,
      statusCode: idempotencyKeys.statusCode,
      responseBody: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, params.userId),
        eq(idempotencyKeys.idempotencyKey, params.idempotencyKey),
        gt(idempotencyKeys.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row || typeof row.statusCode !== 'number') {
    return { status: 'miss' };
  }

  const expectedMethod = params.method.toUpperCase();
  const expectedPath = normalizeIdempotencyPath(params.path);
  const storedMethod = row.method.toUpperCase();
  const storedPath = normalizeIdempotencyPath(row.path);

  if (
    storedMethod !== expectedMethod ||
    storedPath !== expectedPath ||
    !row.requestHash ||
    row.requestHash !== params.requestHash
  ) {
    return { status: 'conflict' };
  }

  return {
    status: 'hit',
    response: {
      statusCode: row.statusCode,
      body: row.responseBody,
    },
  };
}

/**
 * Persists a response for `(userId, idempotencyKey)` bound to `(method, path, requestHash)`
 * for 24 hours and opportunistically prunes expired entries for that user.
 */
export async function storeIdempotentResponse(params: {
  userId: string;
  idempotencyKey: string;
  method: string;
  path: string;
  requestHash: string;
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
        path: normalizeIdempotencyPath(params.path),
        requestHash: params.requestHash,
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
