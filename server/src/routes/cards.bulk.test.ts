import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Atomic bulk behaviour card endpoints:
 *   - POST /api/cards/bulk
 *   - POST /api/cards/bulk-revoke
 *
 * Verifies batch validation, red-card exclusion, duplicate rejection, batch cap,
 * all-or-nothing permission & pupil membership checks, cross-class audit rows,
 * single-broadcast-per-class live-sync fan-out, and atomic batch revocation.
 */
const state = vi.hoisted(() => ({
  accessByClass: new Map<number, Record<string, unknown>>(),
  pupilsByKey: new Map<string, Record<string, unknown> | null>(),
  behaviorTagsById: new Map<
    string,
    { id: string; targetType: string; label: string; isActive: boolean; sortOrder: number }
  >(),
  insertedCards: [] as Array<Record<string, unknown>>,
  insertedAudits: [] as Array<{ table: string | null; values: Record<string, any> }>,
  existingCards: [] as Array<Record<string, unknown>>,
  revokedIds: [] as string[],
  yellowCounts: [] as Array<{ pupilId: number; count: number }>,
  transactionCalls: 0,
  simulateConcurrentRevoke: false,
}));

const broadcastMock = vi.hoisted(() => vi.fn());
const queueNotificationMock = vi.hoisted(() => vi.fn());
const queueWebUntisEventMock = vi.hoisted(() => vi.fn());
const queueWebUntisCorrectionMock = vi.hoisted(() => vi.fn());
const queueTeamsRankMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: vi.fn(async (_user: unknown, classId: number) => {
      return (
        state.accessByClass.get(classId) ?? {
          classId,
          exists: true,
          canRecord: true,
          canRead: true,
          canRate: true,
          canManagePupils: false,
          canRunConference: false,
          isAdmin: false,
          isHeadmaster: false,
          isKv: false,
          teaches: true,
          isCoreTeacher: true,
          subjects: [],
        }
      );
    }),
    findPupilInClass: vi.fn(async (pupilId: number, classId: number) => {
      const key = `${classId}:${pupilId}`;
      if (state.pupilsByKey.has(key)) {
        return state.pupilsByKey.get(key) ?? null;
      }
      return { id: pupilId, classId, fullName: `Pupil ${pupilId}`, isArchived: false };
    }),
  };
});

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
  let cardSeq = 0;

  const dbApi = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table?: unknown) => ({
        where: (condition?: unknown) => {
          if (tableName(table) === 'behavior_tags') {
            // Extract UUID string parameter from Drizzle eq() query chunks
            const chunks = (condition as { queryChunks?: unknown[] } | undefined)?.queryChunks ?? [];
            const matchedId = chunks
              .map((chunk) => (chunk as { value?: unknown })?.value)
              .find((val): val is string => typeof val === 'string');
            const found = matchedId ? state.behaviorTagsById.get(matchedId) : undefined;
            return {
              limit: async () => (found ? [found] : []),
            };
          }
          if (fields && 'count' in fields) {
            return {
              groupBy: async () => state.yellowCounts,
            };
          }
          return Promise.resolve(state.existingCards);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const rows = Array.isArray(values) ? values : [values];
        if (tableName(table) === 'behavior_cards') {
          const created = rows.map((row) => {
            cardSeq += 1;
            const id = `00000000-0000-4000-8000-${String(cardSeq).padStart(12, '0')}`;
            state.insertedCards.push(row);
            return {
              id,
              revokedAt: null,
              createdAt: new Date(),
              ...row,
            };
          });
          return {
            returning: async () => created,
          };
        }
        for (const row of rows) {
          state.insertedAudits.push({ table: tableName(table), values: row });
        }
        return Promise.resolve(undefined);
      },
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            const active = state.existingCards.filter((c) => !c.revokedAt);
            const slice = state.simulateConcurrentRevoke ? active.slice(0, Math.max(0, active.length - 1)) : active;
            const updated = slice.map((c) => {
              state.revokedIds.push(String(c.id));
              return { ...c, ...values };
            });
            return updated;
          },
        }),
      }),
    }),
  };

  return {
    ...actual,
    db: {
      ...dbApi,
      transaction: async (fn: (tx: typeof dbApi) => Promise<unknown>) => {
        state.transactionCalls += 1;
        return fn(dbApi);
      },
    },
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
  closeUserWebSockets: vi.fn(),
  resetLiveSyncForTests: vi.fn(),
}));
vi.mock('../lib/teams.js', () => ({ queueRedCardRankChange: queueTeamsRankMock }));
vi.mock('../lib/notification-events.js', () => ({ queueClassEventNotification: queueNotificationMock }));
vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: queueWebUntisEventMock,
  queueWebUntisClassregCorrection: queueWebUntisCorrectionMock,
}));

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-bulk-card-tests',
  CORS_ALLOWED_ORIGINS: '',
  BEHAVIOUR_SCHOOL_WIDE: 'true',
};

let app: FastifyInstance;
let savedEnvironment: NodeJS.ProcessEnv;
let configModule: typeof import('../config.js');

function cookieFor(overrides: Record<string, unknown> = {}) {
  return `smile_session=${app.jwt.sign({
    id: 'teacher-1',
    username: 'teacher1',
    role: 'teacher',
    teacherId: 101,
    mustChangePassword: false,
    sessionVersion: 0,
    ...overrides,
  })}`;
}

function postBulk(payload: Record<string, unknown>, cookie = cookieFor()) {
  return app.inject({
    method: 'POST',
    url: '/api/cards/bulk',
    headers: { cookie },
    payload,
  });
}

function postBulkRevoke(payload: Record<string, unknown>, cookie = cookieFor()) {
  return app.inject({
    method: 'POST',
    url: '/api/cards/bulk-revoke',
    headers: { cookie },
    payload,
  });
}

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  configModule = await import('../config.js');
  const { buildServer } = await import('../index.js');
  app = await buildServer(async () => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
    role: 'teacher',
  }));
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app?.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnvironment)) delete process.env[key];
  }
  Object.assign(process.env, savedEnvironment);
});

beforeEach(() => {
  (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = true;
  state.accessByClass.clear();
  state.pupilsByKey.clear();
  state.behaviorTagsById.clear();
  state.insertedCards = [];
  state.insertedAudits = [];
  state.existingCards = [];
  state.revokedIds = [];
  state.yellowCounts = [];
  state.transactionCalls = 0;
  state.simulateConcurrentRevoke = false;
  broadcastMock.mockClear();
  queueNotificationMock.mockClear();
  queueWebUntisEventMock.mockClear();
  queueWebUntisCorrectionMock.mockClear();
  queueTeamsRankMock.mockClear();
});

describe('POST /api/cards/bulk', () => {
  it('issues 10 green cards in one transaction with one live-sync broadcast per class', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ pupilId: i + 1, classId: 3 }));

    const res = await postBulk({
      items,
      cardType: 'green',
      note: 'Tolle Gruppenarbeit!',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.cards).toHaveLength(10);
    expect(body.alertTriggered).toBe(false);
    expect(state.transactionCalls).toBe(1);
    expect(state.insertedCards).toHaveLength(10);
    expect(broadcastMock).toHaveBeenCalledTimes(1);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        type: 'CARDS_BULK_ISSUED',
        classId: 3,
        cardType: 'green',
      }),
    );
    expect(queueNotificationMock).toHaveBeenCalledTimes(10);
    expect(queueWebUntisEventMock).not.toHaveBeenCalled();
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('rejects red cards via schema validation and writes zero rows', async () => {
    const res = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'red',
      note: 'Störung',
    });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('rejects duplicate pupilId entries and writes zero rows', async () => {
    const res = await postBulk({
      items: [
        { pupilId: 5, classId: 3 },
        { pupilId: 5, classId: 3 },
      ],
      cardType: 'green',
    });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
  });

  it('rejects batches exceeding 60 pupils', async () => {
    const items = Array.from({ length: 61 }, (_, i) => ({ pupilId: i + 1, classId: 3 }));
    const res = await postBulk({ items, cardType: 'green' });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
  });

  it('fails with 403 and writes zero rows if any target class is unauthorized', async () => {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
    state.accessByClass.set(3, { classId: 3, exists: true, canRecord: true, canRead: true });
    state.accessByClass.set(4, { classId: 4, exists: true, canRecord: false, canRead: false });

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 4 },
      ],
      cardType: 'yellow',
    });

    expect(res.statusCode).toBe(403);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
    expect(state.insertedAudits).toHaveLength(0);
  });

  it('fails with 400 and writes zero rows if any pupil does not belong to its class', async () => {
    state.pupilsByKey.set('3:2', null);

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 3 },
      ],
      cardType: 'green',
    });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
  });

  it('audits cross-class pupils, evaluates yellow alerts, and broadcasts once per class', async () => {
    state.accessByClass.set(3, { classId: 3, exists: true, canRecord: true, canRead: true });
    state.accessByClass.set(4, { classId: 4, exists: true, canRecord: false, canRead: false });
    state.yellowCounts = [
      { pupilId: 1, count: 1 },
      { pupilId: 2, count: configModule.config.yellowCardAlertThreshold },
      { pupilId: 3, count: 1 },
    ];

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 4 },
        { pupilId: 3, classId: 4 },
      ],
      cardType: 'yellow',
      note: 'Pausenaufsicht',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.cards).toHaveLength(3);
    expect(body.alertTriggered).toBe(true);
    expect(body.alertPupilIds).toEqual([2]);

    const crossAudits = state.insertedAudits.filter(
      (row) => row.values.action === 'CROSS_CLASS_BEHAVIOUR_CARD',
    );
    expect(crossAudits).toHaveLength(2);
    expect(crossAudits.map((a) => a.values.entityId).sort()).toEqual(['2', '3']);

    // One broadcast for class 3, one for class 4.
    expect(broadcastMock).toHaveBeenCalledTimes(2);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ type: 'CARDS_BULK_ISSUED', classId: 3, alertTriggered: false }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ type: 'CARDS_BULK_ISSUED', classId: 4, alertTriggered: true }),
    );
    expect(queueWebUntisEventMock).toHaveBeenCalledTimes(3);
    expect(queueTeamsRankMock).toHaveBeenCalledTimes(3);
  });

  it('persists tagId on every bulk card, attaches tagLabel, audits cross-class tags, and forwards combineTagAndNote', async () => {
    const GREEN_TAG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    state.behaviorTagsById.set(GREEN_TAG_ID, {
      id: GREEN_TAG_ID,
      targetType: 'green',
      label: 'Teamarbeit',
      isActive: true,
      sortOrder: 1,
    });
    state.accessByClass.set(3, { classId: 3, exists: true, canRecord: true, canRead: true });
    state.accessByClass.set(4, { classId: 4, exists: true, canRecord: false, canRead: false });

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 4 },
      ],
      cardType: 'green',
      note: 'Sehr ruhig gearbeitet',
      tagId: GREEN_TAG_ID,
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.cards).toHaveLength(2);
    expect(body.cards.every((c: any) => c.tagId === GREEN_TAG_ID && c.tagLabel === 'Teamarbeit')).toBe(true);
    expect(state.insertedCards.every((c) => c.tagId === GREEN_TAG_ID)).toBe(true);

    const crossAudits = state.insertedAudits.filter(
      (row) => row.values.action === 'CROSS_CLASS_BEHAVIOUR_CARD',
    );
    expect(crossAudits).toHaveLength(1);
    expect(crossAudits[0]!.values.payload).toMatchObject({
      classId: 4,
      cardType: 'green',
      tagId: GREEN_TAG_ID,
      tagLabel: 'Teamarbeit',
      note: 'Sehr ruhig gearbeitet',
      bulk: true,
    });

    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        type: 'CARDS_BULK_ISSUED',
        cards: [expect.objectContaining({ tagId: GREEN_TAG_ID, tagLabel: 'Teamarbeit' })],
      }),
    );
    expect(queueNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 'Teamarbeit: Sehr ruhig gearbeitet',
      }),
    );
  });

  it('forwards combineTagAndNote to WebUntis and rank-change queues for yellow bulk cards', async () => {
    const YELLOW_TAG_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    state.behaviorTagsById.set(YELLOW_TAG_ID, {
      id: YELLOW_TAG_ID,
      targetType: 'yellow',
      label: 'Unterrichtsstörung',
      isActive: true,
      sortOrder: 1,
    });

    const res = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'yellow',
      note: null,
      tagId: YELLOW_TAG_ID,
    });

    expect(res.statusCode).toBe(201);
    expect(queueNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({ note: 'Unterrichtsstörung' }),
    );
    expect(queueWebUntisEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ note: 'Unterrichtsstörung' }),
    );
    expect(queueTeamsRankMock).toHaveBeenCalledWith(
      expect.objectContaining({ note: 'Unterrichtsstörung' }),
    );
  });

  it('rejects a bulk request with a mismatched targetType tagId before opening a transaction', async () => {
    const GREEN_TAG_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    state.behaviorTagsById.set(GREEN_TAG_ID, {
      id: GREEN_TAG_ID,
      targetType: 'green',
      label: 'Teamarbeit',
      isActive: true,
      sortOrder: 1,
    });

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 3 },
      ],
      cardType: 'yellow',
      tagId: GREEN_TAG_ID,
    });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('rejects a bulk request with an invalid or inactive tagId before opening a transaction', async () => {
    const INACTIVE_TAG_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    state.behaviorTagsById.set(INACTIVE_TAG_ID, {
      id: INACTIVE_TAG_ID,
      targetType: 'green',
      label: 'Archivierter Tag',
      isActive: false,
      sortOrder: 1,
    });

    const badUuidRes = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'green',
      tagId: 'not-a-uuid',
    });
    expect(badUuidRes.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);

    const inactiveRes = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'green',
      tagId: INACTIVE_TAG_ID,
    });
    expect(inactiveRes.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
  });
});

describe('POST /api/cards/bulk-revoke', () => {
  const CARD_A = '11111111-1111-4111-8111-111111111111';
  const CARD_B = '22222222-2222-4222-8222-222222222222';
  const CARD_C = '33333333-3333-4333-8333-333333333333';

  it('revokes a batch of cards in one transaction and broadcasts once per class', async () => {
    state.existingCards = [
      { id: CARD_A, pupilId: 1, classId: 3, teacherId: 101, cardType: 'yellow', note: 'n1', createdAt: new Date(), revokedAt: null },
      { id: CARD_B, pupilId: 2, classId: 3, teacherId: 101, cardType: 'yellow', note: 'n1', createdAt: new Date(), revokedAt: null },
      { id: CARD_C, pupilId: 3, classId: 4, teacherId: 101, cardType: 'green', note: null, createdAt: new Date(), revokedAt: null },
    ];

    const res = await postBulkRevoke({ cardIds: [CARD_A, CARD_B, CARD_C] });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.revokedCount).toBe(3);
    expect(state.transactionCalls).toBe(1);
    expect(state.insertedAudits.filter((a) => a.values.action === 'CARD_REVOKED')).toHaveLength(3);
    expect(broadcastMock).toHaveBeenCalledTimes(2);
    expect(broadcastMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ type: 'CARDS_BULK_REVOKED', classId: 3 }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ type: 'CARDS_BULK_REVOKED', classId: 4 }),
    );
    expect(queueWebUntisCorrectionMock).toHaveBeenCalledTimes(2);
    expect(queueTeamsRankMock).toHaveBeenCalledTimes(2);
  });

  it('rejects with 403 and revokes zero cards if caller cannot modify one card in the batch', async () => {
    state.accessByClass.set(3, {
      classId: 3,
      exists: true,
      canRecord: true,
      isKv: false,
      isHeadmaster: false,
      isAdmin: false,
    });
    state.existingCards = [
      { id: CARD_A, pupilId: 1, classId: 3, teacherId: 101, cardType: 'green', note: null, createdAt: new Date(), revokedAt: null },
      { id: CARD_B, pupilId: 2, classId: 3, teacherId: 999, cardType: 'green', note: null, createdAt: new Date(), revokedAt: null },
    ];

    const res = await postBulkRevoke({ cardIds: [CARD_A, CARD_B] });

    expect(res.statusCode).toBe(403);
    expect(state.transactionCalls).toBe(0);
    expect(state.revokedIds).toHaveLength(0);
  });

  it('rejects invalid UUIDs with 400', async () => {
    const res = await postBulkRevoke({ cardIds: ['not-a-uuid'] });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 when any requested card does not exist', async () => {
    state.existingCards = [
      { id: CARD_A, pupilId: 1, classId: 3, teacherId: 101, cardType: 'green', note: null, createdAt: new Date(), revokedAt: null },
    ];
    const res = await postBulkRevoke({ cardIds: [CARD_A, CARD_B] });
    expect(res.statusCode).toBe(404);
  });
});
