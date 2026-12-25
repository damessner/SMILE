import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Atomic bulk pupil import endpoint:
 *   POST /api/pupils/bulk
 *
 * Verifies batch creation of 25 pupils in one transaction, duplicate skipping
 * against active class pupils and within the batch, `skipDuplicates: false`,
 * auth/class/LW_CLASS_ID guardrails, batch size & name length limits, single
 * `BULK_ADD_PUPILS` audit log, single `PUPIL_ROSTER_CHANGED` broadcast, and
 * transactional rollback on DB error.
 */
const state = vi.hoisted(() => ({
  access: {
    classId: 10,
    exists: true,
    canRecord: true,
    canRead: true,
    canRate: true,
    canManagePupils: true,
    canRunConference: true,
    isAdmin: false,
    isHeadmaster: false,
    isKv: true,
    teaches: true,
    isCoreTeacher: true,
    subjects: [] as string[],
  },
  existingActivePupils: [] as Array<{ id: number; classId: number; fullName: string; isArchived: boolean }>,
  insertedPupils: [] as Array<{ id: number; classId: number; fullName: string; isArchived: boolean }>,
  insertedAudits: [] as Array<Record<string, unknown>>,
  transactionCalls: 0,
  failOnPupilInsert: false,
  nextId: 1000,
}));

const mocks = vi.hoisted(() => ({
  broadcastToClass: vi.fn(),
  getClassAccess: vi.fn(),
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: mocks.getClassAccess.mockImplementation(async (_user: unknown, classId: number) => ({
      ...state.access,
      classId,
    })),
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: mocks.broadcastToClass,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');

  const tableName = (table: unknown): string | null => {
    try {
      return getTableName(table as never);
    } catch {
      return null;
    }
  };

  const makeTx = () => {
    const stagedPupils: Array<{ id: number; classId: number; fullName: string; isArchived: boolean }> = [];
    const stagedAudits: Array<Record<string, unknown>> = [];

    return {
      stagedPupils,
      stagedAudits,
      tx: {
        select: () => ({
          from: (table: unknown) => ({
            where: async () => {
              if (tableName(table) === 'pupils') {
                return state.existingActivePupils
                  .filter((p) => !p.isArchived)
                  .map((p) => ({ fullName: p.fullName }));
              }
              return [];
            },
          }),
        }),
        insert: (table: unknown) => ({
          values: (rawValues: Record<string, unknown> | Array<Record<string, unknown>>) => {
            const name = tableName(table);
            const rows = Array.isArray(rawValues) ? rawValues : [rawValues];

            if (name === 'pupils') {
              return {
                returning: async () => {
                  if (state.failOnPupilInsert) {
                    throw new Error('simulated db insert failure');
                  }
                  const created = rows.map((row) => {
                    state.nextId += 1;
                    return {
                      id: state.nextId,
                      classId: Number(row.classId),
                      fullName: String(row.fullName),
                      isArchived: Boolean(row.isArchived),
                    };
                  });
                  stagedPupils.push(...created);
                  return created;
                },
              };
            }

            if (name === 'audit_logs') {
              stagedAudits.push(...rows);
            }
            return Promise.resolve(rows);
          },
        }),
      },
    };
  };

  return {
    ...actual,
    db: {
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        state.transactionCalls += 1;
        const { tx, stagedPupils, stagedAudits } = makeTx();
        const result = await fn(tx);
        // Commit only if fn did not throw.
        state.insertedPupils.push(...stagedPupils);
        state.insertedAudits.push(...stagedAudits);
        return result;
      },
    },
  };
});

import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { pupilRoutes } from './pupils.js';
import { LW_CLASS_ID } from '../lib/guards.js';

let app: FastifyInstance;

function authCookie(overrides: Record<string, unknown> = {}): string {
  const token = app.jwt.sign({
    id: 'u-kv',
    teacherId: 101,
    username: 'kv',
    role: 'teacher',
    mustChangePassword: false,
    sessionVersion: 0,
    ...overrides,
  });
  return `smile_token=${token}`;
}

beforeAll(async () => {
  app = Fastify();
  await app.register(cookie);
  await app.register(jwt, {
    secret: 'test-secret-for-pupils-bulk-route-123456',
    cookie: { cookieName: 'smile_token', signed: false },
  });
  app.decorate('authenticate', async (request, reply) => {
    try {
      const decoded = await request.jwtVerify();
      request.authUser = decoded as import('../lib/guards.js').AuthUser;
    } catch {
      return reply.status(401).send({ error: 'Nicht authentifiziert' });
    }
  });
  await app.register(pupilRoutes, { prefix: '/api/pupils' });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  state.access = {
    classId: 10,
    exists: true,
    canRecord: true,
    canRead: true,
    canRate: true,
    canManagePupils: true,
    canRunConference: true,
    isAdmin: false,
    isHeadmaster: false,
    isKv: true,
    teaches: true,
    isCoreTeacher: true,
    subjects: [],
  };
  state.existingActivePupils = [];
  state.insertedPupils = [];
  state.insertedAudits = [];
  state.transactionCalls = 0;
  state.failOnPupilInsert = false;
  state.nextId = 1000;
});

describe('POST /api/pupils/bulk', () => {
  it('creates 25 pupils atomically in one transaction with one audit log and one live-sync broadcast', async () => {
    const names = Array.from({ length: 25 }, (_, i) => `Schüler*in ${i + 1} ÖÄÜß`);

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: names, skipDuplicates: true },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.createdCount).toBe(25);
    expect(body.skippedCount).toBe(0);
    expect(body.skippedNames).toEqual([]);
    expect(body.pupils).toHaveLength(25);
    expect(body.pupils[0].fullName).toBe('Schüler*in 1 ÖÄÜß');

    expect(state.transactionCalls).toBe(1);
    expect(state.insertedPupils).toHaveLength(25);
    expect(state.insertedAudits).toHaveLength(1);
    expect(state.insertedAudits[0]).toMatchObject({
      actorId: 101,
      action: 'BULK_ADD_PUPILS',
      entity: 'pupil',
      entityId: '10',
      payload: expect.objectContaining({
        classId: 10,
        createdCount: 25,
        skippedCount: 0,
      }),
    });
    expect(mocks.broadcastToClass).toHaveBeenCalledTimes(1);
    expect(mocks.broadcastToClass).toHaveBeenCalledWith(10, {
      type: 'PUPIL_ROSTER_CHANGED',
      classId: 10,
    });
  });

  it('skips case-insensitive duplicates against existing active pupils and within the batch when skipDuplicates is true', async () => {
    state.existingActivePupils = [
      { id: 1, classId: 10, fullName: 'Anna Hofer', isArchived: false },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: {
        classId: 10,
        fullNames: ['Lukas Gruber', '  anna hofer ', 'Tobias Moser', 'LUKAS GRUBER'],
        skipDuplicates: true,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.createdCount).toBe(2);
    expect(body.skippedCount).toBe(2);
    expect(body.skippedNames).toEqual(['anna hofer', 'LUKAS GRUBER']);
    expect(body.pupils.map((p: { fullName: string }) => p.fullName)).toEqual([
      'Lukas Gruber',
      'Tobias Moser',
    ]);
    expect(mocks.broadcastToClass).toHaveBeenCalledTimes(1);
  });

  it('inserts duplicates when skipDuplicates is false', async () => {
    state.existingActivePupils = [
      { id: 1, classId: 10, fullName: 'Anna Hofer', isArchived: false },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: {
        classId: 10,
        fullNames: ['Anna Hofer', 'Lukas Gruber'],
        skipDuplicates: false,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.createdCount).toBe(2);
    expect(body.skippedCount).toBe(0);
    expect(state.insertedPupils).toHaveLength(2);
  });

  it('does not broadcast or write audit log when all candidates are skipped', async () => {
    state.existingActivePupils = [
      { id: 1, classId: 10, fullName: 'Anna Hofer', isArchived: false },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: {
        classId: 10,
        fullNames: ['Anna Hofer'],
        skipDuplicates: true,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.createdCount).toBe(0);
    expect(body.skippedCount).toBe(1);
    expect(state.insertedPupils).toHaveLength(0);
    expect(state.insertedAudits).toHaveLength(0);
    expect(mocks.broadcastToClass).not.toHaveBeenCalled();
  });

  it('rejects LW_CLASS_ID with 400 and inserts zero rows', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: LW_CLASS_ID, fullNames: ['Lukas Gruber'] },
    });

    expect(res.statusCode).toBe(400);
    expect(state.insertedPupils).toHaveLength(0);
    expect(mocks.broadcastToClass).not.toHaveBeenCalled();
  });

  it('rejects users without canManagePupils with 403 and inserts zero rows', async () => {
    state.access.canManagePupils = false;
    state.access.isKv = false;

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: ['Lukas Gruber'] },
    });

    expect(res.statusCode).toBe(403);
    expect(state.insertedPupils).toHaveLength(0);
    expect(mocks.broadcastToClass).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      payload: { classId: 10, fullNames: ['Lukas Gruber'] },
    });

    expect(res.statusCode).toBe(401);
    expect(state.insertedPupils).toHaveLength(0);
  });

  it('rejects more than 100 names or names exceeding 200 characters with 400', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `Pupil ${i + 1}`);
    const resTooMany = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: tooMany },
    });
    expect(resTooMany.statusCode).toBe(400);

    const resTooLong = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: ['A'.repeat(201)] },
    });
    expect(resTooLong.statusCode).toBe(400);

    const resBlank = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: ['   '] },
    });
    expect(resBlank.statusCode).toBe(400);
    expect(state.insertedPupils).toHaveLength(0);
  });

  it('commits zero rows and emits no broadcast when the transaction fails', async () => {
    state.failOnPupilInsert = true;

    const res = await app.inject({
      method: 'POST',
      url: '/api/pupils/bulk',
      headers: { cookie: authCookie() },
      payload: { classId: 10, fullNames: ['Lukas Gruber', 'Hannah Bauer'] },
    });

    expect(res.statusCode).toBe(500);
    expect(state.insertedPupils).toHaveLength(0);
    expect(state.insertedAudits).toHaveLength(0);
    expect(mocks.broadcastToClass).not.toHaveBeenCalled();
  });
});
