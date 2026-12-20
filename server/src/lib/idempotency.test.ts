import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbState = vi.hoisted(() => ({
  rows: [] as Array<{
    userId: string;
    idempotencyKey: string;
    method: string;
    path: string;
    requestHash: string | null;
    statusCode: number;
    responseBody: unknown;
    expiresAt: Date;
  }>,
  insertShouldThrow: false,
}));

vi.mock('../db/index.js', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            const now = Date.now();
            return dbState.rows.filter((r) => r.expiresAt.getTime() > now).slice(0, 1);
          },
        }),
      }),
    }),
    insert: () => ({
      values: (row: (typeof dbState.rows)[number]) => ({
        onConflictDoNothing: async () => {
          if (dbState.insertShouldThrow) {
            throw new Error('simulated DB error');
          }
          const exists = dbState.rows.some(
            (r) => r.userId === row.userId && r.idempotencyKey === row.idempotencyKey,
          );
          if (!exists) {
            dbState.rows.push(row);
          }
        },
      }),
    }),
    delete: () => ({
      where: async () => undefined,
    }),
  },
}));

import {
  computeIdempotencyRequestHash,
  lookupIdempotentResponse,
  normalizeIdempotencyPath,
  storeIdempotentResponse,
} from './idempotency.js';

describe('idempotency helpers', () => {
  beforeEach(() => {
    dbState.rows = [];
    dbState.insertShouldThrow = false;
  });

  it('normalizes request paths by stripping query strings, fragments, and trailing slashes', () => {
    expect(normalizeIdempotencyPath('/api/cards')).toBe('/api/cards');
    expect(normalizeIdempotencyPath('/api/cards/')).toBe('/api/cards');
    expect(normalizeIdempotencyPath('/api/cards?retry=1&ts=123')).toBe('/api/cards');
    expect(normalizeIdempotencyPath('/api/cards/#section')).toBe('/api/cards');
    expect(normalizeIdempotencyPath('/')).toBe('/');
    expect(normalizeIdempotencyPath('')).toBe('/');
  });

  it('computes identical SHA-256 digests for semantically identical JSON regardless of key order', () => {
    const hashA = computeIdempotencyRequestHash({
      pupilId: 101,
      classId: 10,
      cardType: 'green',
      note: 'Hilfsbereit',
      meta: { b: 2, a: 1 },
      optional: undefined,
    });
    const hashB = computeIdempotencyRequestHash({
      meta: { a: 1, b: 2 },
      note: 'Hilfsbereit',
      cardType: 'green',
      classId: 10,
      pupilId: 101,
    });

    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);

    const hashDifferentPayload = computeIdempotencyRequestHash({
      pupilId: 202,
      classId: 10,
      cardType: 'green',
      note: 'Hilfsbereit',
      meta: { a: 1, b: 2 },
    });
    expect(hashDifferentPayload).not.toBe(hashA);

    expect(computeIdempotencyRequestHash(undefined)).toBe(computeIdempotencyRequestHash(null));
  });

  it('returns hit for matching method, normalized path, and requestHash', async () => {
    const requestHash = computeIdempotencyRequestHash({ pupilId: 101, classId: 10 });
    await storeIdempotentResponse({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      method: 'post',
      path: '/api/cards?source=outbox',
      requestHash,
      statusCode: 201,
      body: { card: { id: 'card-1' } },
    });

    expect(dbState.rows).toHaveLength(1);
    expect(dbState.rows[0]?.method).toBe('POST');
    expect(dbState.rows[0]?.path).toBe('/api/cards');
    expect(dbState.rows[0]?.requestHash).toBe(requestHash);

    const result = await lookupIdempotentResponse({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      method: 'POST',
      path: '/api/cards?retry=2',
      requestHash,
    });
    expect(result).toEqual({
      status: 'hit',
      response: { statusCode: 201, body: { card: { id: 'card-1' } } },
    });
  });

  it('returns conflict when method, path, or requestHash differs', async () => {
    const hashA = computeIdempotencyRequestHash({ pupilId: 101 });
    const hashB = computeIdempotencyRequestHash({ pupilId: 202 });
    await storeIdempotentResponse({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      method: 'POST',
      path: '/api/cards',
      requestHash: hashA,
      statusCode: 201,
      body: { ok: true },
    });

    expect(
      await lookupIdempotentResponse({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        method: 'DELETE',
        path: '/api/cards',
        requestHash: hashA,
      }),
    ).toEqual({ status: 'conflict' });

    expect(
      await lookupIdempotentResponse({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        method: 'POST',
        path: '/api/timeouts',
        requestHash: hashA,
      }),
    ).toEqual({ status: 'conflict' });

    expect(
      await lookupIdempotentResponse({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        method: 'POST',
        path: '/api/cards',
        requestHash: hashB,
      }),
    ).toEqual({ status: 'conflict' });
  });

  it('treats pre-migration rows with null request_hash as conflict', async () => {
    dbState.rows.push({
      userId: 'user-1',
      idempotencyKey: 'legacy-key',
      method: 'POST',
      path: '/api/cards',
      requestHash: null,
      statusCode: 201,
      responseBody: { card: { id: 'legacy' } },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const result = await lookupIdempotentResponse({
      userId: 'user-1',
      idempotencyKey: 'legacy-key',
      method: 'POST',
      path: '/api/cards',
      requestHash: computeIdempotencyRequestHash({ pupilId: 101 }),
    });
    expect(result).toEqual({ status: 'conflict' });
  });

  it('returns miss when no live row exists or row is expired', async () => {
    dbState.rows.push({
      userId: 'user-1',
      idempotencyKey: 'expired-key',
      method: 'POST',
      path: '/api/cards',
      requestHash: computeIdempotencyRequestHash({ pupilId: 101 }),
      statusCode: 201,
      responseBody: { ok: true },
      expiresAt: new Date(Date.now() - 1000),
    });

    const result = await lookupIdempotentResponse({
      userId: 'user-1',
      idempotencyKey: 'expired-key',
      method: 'POST',
      path: '/api/cards',
      requestHash: computeIdempotencyRequestHash({ pupilId: 101 }),
    });
    expect(result).toEqual({ status: 'miss' });
  });

  it('keeps storeIdempotentResponse best-effort when DB write fails', async () => {
    dbState.insertShouldThrow = true;
    await expect(
      storeIdempotentResponse({
        userId: 'user-1',
        idempotencyKey: 'key-err',
        method: 'POST',
        path: '/api/cards',
        requestHash: computeIdempotencyRequestHash({ pupilId: 101 }),
        statusCode: 201,
        body: { ok: true },
      }),
    ).resolves.toBeUndefined();
  });
});
