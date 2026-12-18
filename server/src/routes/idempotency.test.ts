import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Server-side idempotency tests for offline outbox replays:
 *   - POST /api/cards
 *   - POST /api/cards/bulk
 *   - POST /api/timeouts
 *   - POST /api/cards/:id/revoke
 *   - POST /api/timeouts/:id/resolve
 *   - DELETE /api/timeouts/:id
 */

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

const state = vi.hoisted(() => ({
  idempotencyStore: new Map<
    string,
    { statusCode: number; responseBody: unknown; expiresAt: Date }
  >(),
  insertedCards: [] as Array<Record<string, unknown>>,
  insertedTimeouts: [] as Array<Record<string, unknown>>,
  existingCard: null as Record<string, unknown> | null,
  existingTimeout: null as Record<string, unknown> | null,
  deletedAuditRow: null as { actorId: number | null } | null,
  canRecord: true,
  canActOnTimeout: true,
  isSchoolLeader: false,
}));

const broadcastMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/idempotency.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/idempotency.js')>();
  return {
    ...actual,
    lookupIdempotentResponse: vi.fn(async (userId: string, key: string) => {
      const entry = state.idempotencyStore.get(`${userId}:${key}`);
      if (!entry || entry.expiresAt.getTime() <= Date.now()) return null;
      return { statusCode: entry.statusCode, body: entry.responseBody };
    }),
    storeIdempotentResponse: vi.fn(
      async (params: {
        userId: string;
        idempotencyKey: string;
        statusCode: number;
        body: unknown;
      }) => {
        const composite = `${params.userId}:${params.idempotencyKey}`;
        if (!state.idempotencyStore.has(composite)) {
          state.idempotencyStore.set(composite, {
            statusCode: params.statusCode,
            responseBody: params.body,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        }
      },
    ),
  };
});

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  const makeClassAccess = (classId: number) => ({
    classId,
    exists: true,
    canRecord: state.canRecord,
    canRead: true,
    canRate: true,
    canManagePupils: false,
    canRunConference: false,
    isAdmin: false,
    isHeadmaster: false,
    isKv: false,
    teaches: state.canRecord,
    isCoreTeacher: state.canRecord,
    subjects: [],
  });
  return {
    ...actual,
    getClassAccess: vi.fn(async (_user: unknown, classId: number) => makeClassAccess(classId)),
    getClassAccessMap: vi.fn(async (_user: unknown, classIds: number[]) =>
      new Map(classIds.map((classId) => [classId, makeClassAccess(classId)])),
    ),
    findPupilInClass: vi.fn(async (pupilId: number, classId: number) => ({
      id: pupilId,
      classId,
      fullName: `Pupil ${pupilId}`,
      isArchived: false,
    })),
    findPupilsInClasses: vi.fn(async (items: Array<{ pupilId: number; classId: number }>) =>
      new Map(
        items.map(({ pupilId, classId }) => [
          pupilId,
          { id: pupilId, classId, fullName: `Pupil ${pupilId}`, isArchived: false },
        ]),
      ),
    ),
    isSchoolLeader: vi.fn(async () => state.isSchoolLeader),
  };
});

vi.mock('../lib/lw-duty.js', () => ({
  canActOnTimeout: vi.fn(async () => state.canActOnTimeout),
  timeoutVisibility: vi.fn(async () => ({ onDuty: true, classIds: [1] })),
}));

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
}));

vi.mock('../lib/notification-events.js', () => ({
  queueClassEventNotification: vi.fn(),
  queueClassEventNotifications: vi.fn(),
  queueTimeoutEscalationNotification: vi.fn(),
}));

vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: vi.fn(),
  queueWebUntisClassregEvents: vi.fn(),
  queueWebUntisClassregCorrection: vi.fn(),
  queueWebUntisClassregCorrections: vi.fn(),
  reconcileWebUntisClassregDeletion: vi.fn(),
}));

vi.mock('../lib/teams.js', () => ({
  queueRedCardRankChange: vi.fn(),
  queueRedCardRankChanges: vi.fn(),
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
  let seq = 0;

  const dbApi: any = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const name = tableName(table);
        const makeResult = (): any => {
          if (fields && 'count' in fields) {
            return [{ count: 1 }];
          }
          if (name === 'behavior_cards') {
            return state.existingCard ? [state.existingCard] : [];
          }
          if (name === 'timeout_incidents') {
            return state.existingTimeout ? [state.existingTimeout] : [];
          }
          if (name === 'audit_logs') {
            return state.deletedAuditRow ? [state.deletedAuditRow] : [];
          }
          return [];
        };
        return {
          where: () => {
            const rows = makeResult();
            const p: any = Promise.resolve(rows);
            p.limit = () => Promise.resolve(rows);
            p.groupBy = () => Promise.resolve([]);
            return p;
          },
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const name = tableName(table);
        const rows = Array.isArray(values) ? values : [values];
        if (name === 'behavior_cards') {
          const created = rows.map((row) => {
            seq += 1;
            const id = `10000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
            const record = { id, revokedAt: null, createdAt: new Date(), ...row };
            state.insertedCards.push(record);
            return record;
          });
          return { returning: async () => created };
        }
        if (name === 'timeout_incidents') {
          const created = rows.map((row) => {
            seq += 1;
            const id = `20000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
            const record = { id, sentAt: new Date(), ...row };
            state.insertedTimeouts.push(record);
            return record;
          });
          return { returning: async () => created };
        }
        return {
          returning: async () => rows,
          onConflictDoNothing: async () => undefined,
        };
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            const name = tableName(table);
            if (name === 'behavior_cards' && state.existingCard && !state.existingCard.revokedAt) {
              state.existingCard = { ...state.existingCard, ...values };
              return [state.existingCard];
            }
            if (
              name === 'timeout_incidents' &&
              state.existingTimeout &&
              state.existingTimeout.status === 'active'
            ) {
              state.existingTimeout = { ...state.existingTimeout, ...values };
              return [state.existingTimeout];
            }
            return [];
          },
        }),
      }),
    }),
    delete: (table: unknown) => ({
      where: () => ({
        returning: async () => {
          const name = tableName(table);
          if (name === 'timeout_incidents' && state.existingTimeout) {
            const deleted = state.existingTimeout;
            state.existingTimeout = null;
            return [deleted];
          }
          return [];
        },
      }),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(dbApi),
  };

  return {
    ...actual,
    db: dbApi,
    getPool: vi.fn(() => ({ query: vi.fn(async () => ({ rows: [] })) })),
  };
});

let app: FastifyInstance | null = null;
let currentUser: {
  id: string;
  username: string;
  role: 'admin' | 'teacher' | 'pupil';
  teacherId: number;
} = {
  id: 'user-a-uuid',
  username: 'teacher.a',
  role: 'teacher',
  teacherId: 42,
};

const CARD_ID = '0a4a88cd-2379-4ae4-a482-dd4b14d94bf1';
const TIMEOUT_ID = '0a4a88cd-2379-4ae4-a482-dd4b14d94bf2';

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const [{ cardRoutes }, { timeoutRoutes }, FastifyMod] = await Promise.all([
    import('./cards.js'),
    import('./timeouts.js'),
    import('fastify'),
  ]);
  const Fastify = FastifyMod.default;
  app = Fastify();
  app.decorate('authenticate', async (request: any) => {
    request.authUser = currentUser;
  });
  await app.register(cardRoutes, { prefix: '/api/cards' });
  await app.register(timeoutRoutes, { prefix: '/api/timeouts' });
  await app.ready();

  for (const key of Object.keys(process.env)) {
    if (!(key in TEST_ENV)) delete process.env[key];
  }
  Object.assign(process.env, saved);
});

afterAll(async () => {
  if (app) await app.close();
});

beforeEach(() => {
  state.idempotencyStore.clear();
  state.insertedCards = [];
  state.insertedTimeouts = [];
  state.existingCard = null;
  state.existingTimeout = null;
  state.deletedAuditRow = null;
  state.canRecord = true;
  state.canActOnTimeout = true;
  state.isSchoolLeader = false;
  currentUser = {
    id: 'user-a-uuid',
    username: 'teacher.a',
    role: 'teacher',
    teacherId: 42,
  };
  broadcastMock.mockReset();
});

describe('Server route idempotency', () => {
  it('replaying POST /api/cards with the same Idempotency-Key creates only one card and returns cached response', async () => {
    const first = await app!.inject({
      method: 'POST',
      url: '/api/cards',
      headers: { 'idempotency-key': 'outbox-card-1' },
      payload: { pupilId: 101, classId: 3, cardType: 'green', note: 'Hilfsbereit' },
    });
    expect(first.statusCode).toBe(201);
    expect(state.insertedCards).toHaveLength(1);
    expect(broadcastMock).toHaveBeenCalledTimes(1);

    const second = await app!.inject({
      method: 'POST',
      url: '/api/cards',
      headers: { 'idempotency-key': 'outbox-card-1' },
      payload: { pupilId: 101, classId: 3, cardType: 'green', note: 'Hilfsbereit' },
    });
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(state.insertedCards).toHaveLength(1);
    expect(broadcastMock).toHaveBeenCalledTimes(1);
  });

  it('scopes Idempotency-Key per user_id so another teacher using the same key is isolated', async () => {
    const first = await app!.inject({
      method: 'POST',
      url: '/api/cards',
      headers: { 'idempotency-key': 'shared-key-1' },
      payload: { pupilId: 101, classId: 3, cardType: 'green', note: 'Tolle Mitarbeit' },
    });
    expect(first.statusCode).toBe(201);

    currentUser = { id: 'user-b-uuid', username: 'teacher.b', role: 'teacher', teacherId: 43 };
    const second = await app!.inject({
      method: 'POST',
      url: '/api/cards',
      headers: { 'idempotency-key': 'shared-key-1' },
      payload: { pupilId: 101, classId: 3, cardType: 'green', note: 'Tolle Mitarbeit' },
    });
    expect(second.statusCode).toBe(201);
    expect(state.insertedCards).toHaveLength(2);
  });

  it('replaying POST /api/cards/bulk with the same Idempotency-Key inserts once and returns cached response', async () => {
    const payload = {
      items: [
        { pupilId: 101, classId: 3 },
        { pupilId: 102, classId: 3 },
      ],
      cardType: 'green',
      note: 'Tolle Stunde',
    };
    const first = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk',
      headers: { 'idempotency-key': 'outbox-bulk-1' },
      payload,
    });
    expect(first.statusCode).toBe(201);
    expect(state.insertedCards).toHaveLength(2);

    const second = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk',
      headers: { 'idempotency-key': 'outbox-bulk-1' },
      payload,
    });
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(state.insertedCards).toHaveLength(2);
  });

  it('replaying POST /api/timeouts with the same Idempotency-Key creates only one incident and returns cached response', async () => {
    const payload = {
      pupilId: 101,
      classId: 3,
      kind: 'timeout',
      taskAssignment: 'Arbeitsblatt S. 42',
    };
    const first = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      headers: { 'idempotency-key': 'outbox-timeout-1' },
      payload,
    });
    expect(first.statusCode).toBe(201);
    expect(state.insertedTimeouts).toHaveLength(1);

    const second = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      headers: { 'idempotency-key': 'outbox-timeout-1' },
      payload,
    });
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(state.insertedTimeouts).toHaveLength(1);
  });

  it('treats already-revoked card on POST /api/cards/:id/revoke as safe idempotent replay when Idempotency-Key is present', async () => {
    state.existingCard = {
      id: CARD_ID,
      pupilId: 101,
      classId: 3,
      teacherId: 42,
      cardType: 'red',
      note: 'Störung',
      createdAt: new Date(),
      revokedAt: new Date(),
    };

    // Without Idempotency-Key: still 400
    const withoutKey = await app!.inject({
      method: 'POST',
      url: `/api/cards/${CARD_ID}/revoke`,
    });
    expect(withoutKey.statusCode).toBe(400);

    // With Idempotency-Key by authorized issuer: 200 idempotent replay
    const withKey = await app!.inject({
      method: 'POST',
      url: `/api/cards/${CARD_ID}/revoke`,
      headers: { 'idempotency-key': 'outbox-revoke-1' },
    });
    expect(withKey.statusCode).toBe(200);
    expect(withKey.json()).toMatchObject({ success: true, idempotentReplay: true });

    // Unauthorized teacher still gets 403 even with Idempotency-Key
    currentUser = { id: 'other-user', username: 'other', role: 'teacher', teacherId: 99 };
    const unauthorized = await app!.inject({
      method: 'POST',
      url: `/api/cards/${CARD_ID}/revoke`,
      headers: { 'idempotency-key': 'outbox-revoke-unauth' },
    });
    expect(unauthorized.statusCode).toBe(403);
  });

  it('treats already-resolved timeout on POST /api/timeouts/:id/resolve as safe idempotent replay when Idempotency-Key is present', async () => {
    state.existingTimeout = {
      id: TIMEOUT_ID,
      pupilId: 101,
      classId: 3,
      kind: 'timeout',
      status: 'resolved',
      sentByTeacherId: 42,
      resolvedAt: new Date(),
    };

    const withoutKey = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/resolve`,
      payload: { resolutionNote: 'Erledigt' },
    });
    expect(withoutKey.statusCode).toBe(400);

    const withKey = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/resolve`,
      headers: { 'idempotency-key': 'outbox-resolve-1' },
      payload: { resolutionNote: 'Erledigt' },
    });
    expect(withKey.statusCode).toBe(200);
    expect(withKey.json()).toMatchObject({ success: true, idempotentReplay: true });
  });

  it('treats already-deleted timeout on DELETE /api/timeouts/:id as safe idempotent replay when Idempotency-Key is present', async () => {
    state.existingTimeout = {
      id: TIMEOUT_ID,
      pupilId: 101,
      classId: 3,
      kind: 'timeout',
      status: 'active',
      sentByTeacherId: 42,
      sentAt: new Date(),
      recordedAt: new Date(),
      retroactive: false,
      taskAssignment: 'Aufgabe',
      resolvedAt: null,
      resolutionNote: null,
    };

    const first = await app!.inject({
      method: 'DELETE',
      url: `/api/timeouts/${TIMEOUT_ID}`,
      headers: { 'idempotency-key': 'outbox-delete-1' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ success: true, id: TIMEOUT_ID });

    // Immediate retry hits idempotency cache
    const second = await app!.inject({
      method: 'DELETE',
      url: `/api/timeouts/${TIMEOUT_ID}`,
      headers: { 'idempotency-key': 'outbox-delete-1' },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ success: true, id: TIMEOUT_ID });

    // Different key after row is already gone falls back to audit log verification
    state.deletedAuditRow = { actorId: 42 };
    const third = await app!.inject({
      method: 'DELETE',
      url: `/api/timeouts/${TIMEOUT_ID}`,
      headers: { 'idempotency-key': 'outbox-delete-2' },
    });
    expect(third.statusCode).toBe(200);
    expect(third.json()).toMatchObject({ success: true, id: TIMEOUT_ID, idempotentReplay: true });
  });

  it('treats already-revoked cards on POST /api/cards/bulk-revoke as safe idempotent replay when Idempotency-Key is present', async () => {
    state.existingCard = {
      id: CARD_ID,
      pupilId: 101,
      classId: 3,
      teacherId: 42,
      cardType: 'yellow',
      note: 'Störung',
      createdAt: new Date(),
      revokedAt: null,
    };

    const first = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk-revoke',
      headers: { 'idempotency-key': 'outbox-bulk-revoke-1' },
      payload: { cardIds: [CARD_ID] },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ success: true, revokedCount: 1 });
    expect(broadcastMock).toHaveBeenCalledTimes(1);

    // Same key hits idempotency cache without re-broadcasting
    const second = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk-revoke',
      headers: { 'idempotency-key': 'outbox-bulk-revoke-1' },
      payload: { cardIds: [CARD_ID] },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(broadcastMock).toHaveBeenCalledTimes(1);

    // Without Idempotency-Key on already-revoked card: still 400
    const withoutKey = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk-revoke',
      payload: { cardIds: [CARD_ID] },
    });
    expect(withoutKey.statusCode).toBe(400);

    // Different key on already-revoked card by authorized issuer: 200 idempotent replay
    const withNewKey = await app!.inject({
      method: 'POST',
      url: '/api/cards/bulk-revoke',
      headers: { 'idempotency-key': 'outbox-bulk-revoke-2' },
      payload: { cardIds: [CARD_ID] },
    });
    expect(withNewKey.statusCode).toBe(200);
    expect(withNewKey.json()).toMatchObject({
      success: true,
      revokedCount: 1,
      idempotentReplay: true,
    });
  });

  it('replaying POST /api/timeouts/:id/check-in with Idempotency-Key returns cached response without duplicate broadcast', async () => {
    state.existingTimeout = {
      id: TIMEOUT_ID,
      pupilId: 101,
      classId: 3,
      kind: 'timeout',
      status: 'active',
      sentByTeacherId: 42,
      arrivedAt: null,
    };

    const first = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/check-in`,
      headers: { 'idempotency-key': 'outbox-checkin-1' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ success: true });
    expect(broadcastMock).toHaveBeenCalledTimes(2); // class + LW_CLASS_ID

    const second = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/check-in`,
      headers: { 'idempotency-key': 'outbox-checkin-1' },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(broadcastMock).toHaveBeenCalledTimes(2);
  });

  it('treats already-no-show timeout on POST /api/timeouts/:id/no-show as safe idempotent replay when Idempotency-Key is present', async () => {
    state.existingTimeout = {
      id: TIMEOUT_ID,
      pupilId: 101,
      classId: 3,
      kind: 'timeout',
      status: 'no_show',
      sentByTeacherId: 42,
      resolvedAt: new Date(),
    };

    const withoutKey = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/no-show`,
      payload: { resolutionNote: 'Nicht erschienen' },
    });
    expect(withoutKey.statusCode).toBe(400);

    const withKey = await app!.inject({
      method: 'POST',
      url: `/api/timeouts/${TIMEOUT_ID}/no-show`,
      headers: { 'idempotency-key': 'outbox-noshow-1' },
      payload: { resolutionNote: 'Nicht erschienen' },
    });
    expect(withKey.statusCode).toBe(200);
    expect(withKey.json()).toMatchObject({ success: true, idempotentReplay: true });
  });
});
