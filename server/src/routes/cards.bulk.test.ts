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
  insertedCards: [] as Array<Record<string, unknown>>,
  insertedAudits: [] as Array<{ table: string | null; values: Record<string, any> }>,
  existingCards: [] as Array<Record<string, unknown>>,
  revokedIds: [] as string[],
  yellowCounts: [] as Array<{ pupilId: number; count: number }>,
  behaviorTags: [] as Array<{
    id: string;
    targetType: string;
    label: string;
    isActive: boolean;
    sortOrder: number;
  }>,
  transactionCalls: 0,
  userSelectCalls: 0,
  teacherSelectCalls: 0,
  autoSyncCards: true,
  teacherShort: 'MUE',
  simulateConcurrentRevoke: false,
}));

const broadcastMock = vi.hoisted(() => vi.fn());
const getClassAccessMock = vi.hoisted(() => vi.fn());
const getClassAccessMapMock = vi.hoisted(() => vi.fn());
const findPupilInClassMock = vi.hoisted(() => vi.fn());
const findPupilsInClassesMock = vi.hoisted(() => vi.fn());
const queueNotificationMock = vi.hoisted(() => vi.fn());
const queueNotificationsMock = vi.hoisted(() => vi.fn());
const queueWebUntisEventMock = vi.hoisted(() => vi.fn());
const queueWebUntisEventsMock = vi.hoisted(() => vi.fn());
const queueWebUntisCorrectionMock = vi.hoisted(() => vi.fn());
const queueWebUntisCorrectionsMock = vi.hoisted(() => vi.fn());
const reconcileWebUntisDeletionMock = vi.hoisted(() => vi.fn(async () => {}));
const reconcileWebUntisDeletionsMock = vi.hoisted(() =>
  vi.fn(async (_payloads: unknown[], _options?: Record<string, unknown>) => {}),
);
const queueTeamsRankMock = vi.hoisted(() => vi.fn());
const queueTeamsRanksMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  const defaultAccess = (classId: number) =>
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
    };
  const lookupPupil = (pupilId: number, classId: number) => {
    const key = `${classId}:${pupilId}`;
    if (state.pupilsByKey.has(key)) {
      return state.pupilsByKey.get(key) ?? null;
    }
    return { id: pupilId, classId, fullName: `Pupil ${pupilId}`, isArchived: false };
  };
  return {
    ...actual,
    getClassAccess: getClassAccessMock.mockImplementation(
      async (_user: unknown, classId: number) => defaultAccess(classId),
    ),
    getClassAccessMap: getClassAccessMapMock.mockImplementation(
      async (_user: unknown, classIds: readonly number[]) => {
        const result = new Map<number, Record<string, unknown>>();
        for (const cid of new Set(classIds)) {
          result.set(cid, defaultAccess(cid));
        }
        return result;
      },
    ),
    findPupilInClass: findPupilInClassMock.mockImplementation(
      async (pupilId: number, classId: number) => lookupPupil(pupilId, classId),
    ),
    findPupilsInClasses: findPupilsInClassesMock.mockImplementation(
      async (targets: ReadonlyArray<{ pupilId: number; classId: number }>) => {
        const result = new Map<number, Record<string, unknown>>();
        for (const target of targets) {
          const pupil = lookupPupil(target.pupilId, target.classId);
          if (pupil && !pupil.isArchived && pupil.classId === target.classId) {
            result.set(target.pupilId, pupil);
          }
        }
        return result;
      },
    ),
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
        where: () => {
          if (tableName(table) === 'users') {
            state.userSelectCalls += 1;
            return {
              limit: async () => [{ webuntisAutoSyncCards: state.autoSyncCards }],
            };
          }
          if (tableName(table) === 'teachers') {
            state.teacherSelectCalls += 1;
            return {
              limit: async () => [{ shortName: state.teacherShort }],
            };
          }
          if (tableName(table) === 'behavior_tags') {
            return {
              limit: async () => state.behaviorTags.slice(0, 1),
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
vi.mock('../lib/teams.js', () => ({
  queueRedCardRankChange: queueTeamsRankMock,
  queueRedCardRankChanges: queueTeamsRanksMock,
}));
vi.mock('../lib/notification-events.js', () => ({
  queueClassEventNotification: queueNotificationMock,
  queueClassEventNotifications: queueNotificationsMock,
}));
vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: queueWebUntisEventMock,
  queueWebUntisClassregEvents: queueWebUntisEventsMock,
  queueWebUntisClassregCorrection: queueWebUntisCorrectionMock,
  queueWebUntisClassregCorrections: queueWebUntisCorrectionsMock,
  reconcileWebUntisClassregDeletion: reconcileWebUntisDeletionMock,
  reconcileWebUntisClassregDeletions: reconcileWebUntisDeletionsMock,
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
  state.insertedCards = [];
  state.insertedAudits = [];
  state.existingCards = [];
  state.revokedIds = [];
  state.yellowCounts = [];
  state.behaviorTags = [];
  state.transactionCalls = 0;
  state.userSelectCalls = 0;
  state.teacherSelectCalls = 0;
  state.autoSyncCards = true;
  state.teacherShort = 'MUE';
  state.simulateConcurrentRevoke = false;
  broadcastMock.mockClear();
  getClassAccessMock.mockClear();
  getClassAccessMapMock.mockClear();
  findPupilInClassMock.mockClear();
  findPupilsInClassesMock.mockClear();
  queueNotificationMock.mockClear();
  queueNotificationsMock.mockClear();
  queueWebUntisEventMock.mockClear();
  queueWebUntisEventsMock.mockClear();
  queueWebUntisCorrectionMock.mockClear();
  queueWebUntisCorrectionsMock.mockClear();
  reconcileWebUntisDeletionMock.mockClear();
  reconcileWebUntisDeletionsMock.mockClear();
  queueTeamsRankMock.mockClear();
  queueTeamsRanksMock.mockClear();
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
    expect(getClassAccessMapMock).toHaveBeenCalledTimes(1);
    expect(findPupilsInClassesMock).toHaveBeenCalledTimes(1);
    expect(getClassAccessMock).not.toHaveBeenCalled();
    expect(findPupilInClassMock).not.toHaveBeenCalled();
    expect(queueNotificationsMock).toHaveBeenCalledTimes(1);
    expect(queueNotificationsMock.mock.calls[0]![0]).toHaveLength(10);
    expect(queueNotificationMock).not.toHaveBeenCalled();
    expect(queueWebUntisEventsMock).toHaveBeenCalledTimes(1);
    expect(queueWebUntisEventsMock.mock.calls[0]![0]).toHaveLength(10);
    expect(queueWebUntisEventMock).not.toHaveBeenCalled();
    expect(queueTeamsRanksMock).not.toHaveBeenCalled();
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('rejects empty note in bulk issuance and skips WebUntis when autoSyncCards is false', async () => {
    const emptyRes = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'green',
      note: '   ',
    });
    expect(emptyRes.statusCode).toBe(400);

    state.autoSyncCards = false;
    const okRes = await postBulk({
      items: [{ pupilId: 1, classId: 3 }, { pupilId: 2, classId: 3 }],
      cardType: 'green',
      note: 'Gute Teamarbeit',
    });
    expect(okRes.statusCode).toBe(201);
    expect(queueWebUntisEventsMock).not.toHaveBeenCalled();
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
      note: 'Störung',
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
    expect(queueWebUntisEventsMock).toHaveBeenCalledTimes(1);
    expect(queueWebUntisEventsMock.mock.calls[0]![0]).toHaveLength(3);
    expect(queueWebUntisEventMock).not.toHaveBeenCalled();
    expect(queueTeamsRanksMock).toHaveBeenCalledTimes(1);
    expect(queueTeamsRanksMock.mock.calls[0]![0]).toHaveLength(3);
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('returns 404 when any target class does not exist and writes zero rows', async () => {
    state.accessByClass.set(3, { classId: 3, exists: true, canRecord: true, canRead: true });
    state.accessByClass.set(999, { classId: 999, exists: false, canRecord: false, canRead: false });

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 999 },
      ],
      cardType: 'green',
      note: 'Hilfsbereit',
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('Klasse nicht gefunden');
    expect(state.transactionCalls).toBe(0);
    expect(findPupilsInClassesMock).not.toHaveBeenCalled();
  });

  it('rejects archived pupils with 400 and writes zero rows', async () => {
    state.pupilsByKey.set('3:2', { id: 2, classId: 3, fullName: 'Archived Pupil', isArchived: true });

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 3 },
      ],
      cardType: 'yellow',
      note: 'Unruhe',
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Dieser Schüler gehört nicht zu dieser Klasse.');
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
  });

  it('batches validation and post-commit side effects in constant calls for a 60-card yellow batch', async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({
      pupilId: i + 1,
      classId: (i % 4) + 1,
    }));

    const res = await postBulk({
      items,
      cardType: 'yellow',
      note: 'Große Sammelvergabe',
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().cards).toHaveLength(60);
    expect(getClassAccessMapMock).toHaveBeenCalledTimes(1);
    expect(findPupilsInClassesMock).toHaveBeenCalledTimes(1);
    expect(getClassAccessMock).not.toHaveBeenCalled();
    expect(findPupilInClassMock).not.toHaveBeenCalled();
    expect(queueNotificationsMock).toHaveBeenCalledTimes(1);
    expect(queueNotificationsMock.mock.calls[0]![0]).toHaveLength(60);
    expect(queueNotificationMock).not.toHaveBeenCalled();
    expect(queueWebUntisEventsMock).toHaveBeenCalledTimes(1);
    expect(queueWebUntisEventsMock.mock.calls[0]![0]).toHaveLength(60);
    expect(queueWebUntisEventMock).not.toHaveBeenCalled();
    expect(queueTeamsRanksMock).toHaveBeenCalledTimes(1);
    expect(queueTeamsRanksMock.mock.calls[0]![0]).toHaveLength(60);
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('validates and stores optional tagId and combines tag label with note for notifications and WebUntis', async () => {
    const TAG_YELLOW = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    state.behaviorTags = [
      {
        id: TAG_YELLOW,
        targetType: 'yellow',
        label: 'Unterrichtsstörung',
        isActive: true,
        sortOrder: 1,
      },
    ];

    const res = await postBulk({
      items: [
        { pupilId: 1, classId: 3 },
        { pupilId: 2, classId: 3 },
      ],
      cardType: 'yellow',
      tagId: TAG_YELLOW,
      note: 'Wiederholtes Reinrufen',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.cards).toHaveLength(2);
    expect(body.cards[0].tagId).toBe(TAG_YELLOW);
    expect(body.cards[0].tagLabel).toBe('Unterrichtsstörung');
    expect(state.insertedCards.every((c) => c.tagId === TAG_YELLOW)).toBe(true);
    expect(queueNotificationsMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          note: 'Unterrichtsstörung: Wiederholtes Reinrufen',
        }),
      ]),
    );
    expect(queueWebUntisEventsMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          note: 'Unterrichtsstörung: Wiederholtes Reinrufen',
        }),
      ]),
    );
    expect(queueTeamsRanksMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          note: 'Unterrichtsstörung: Wiederholtes Reinrufen',
        }),
      ]),
    );
  });

  it('rejects mismatched or archived tagId with 400 and writes zero rows', async () => {
    const TAG_GREEN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    state.behaviorTags = [
      {
        id: TAG_GREEN,
        targetType: 'green',
        label: 'Hilfsbereitschaft',
        isActive: true,
        sortOrder: 1,
      },
    ];

    const res = await postBulk({
      items: [{ pupilId: 1, classId: 3 }],
      cardType: 'yellow',
      tagId: TAG_GREEN,
    });

    expect(res.statusCode).toBe(400);
    expect(state.transactionCalls).toBe(0);
    expect(state.insertedCards).toHaveLength(0);
    expect(broadcastMock).not.toHaveBeenCalled();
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
    expect(getClassAccessMapMock).toHaveBeenCalledTimes(1);
    expect(getClassAccessMock).not.toHaveBeenCalled();
    expect(reconcileWebUntisDeletionsMock).toHaveBeenCalledTimes(1);
    expect(reconcileWebUntisDeletionsMock.mock.calls[0]![0]).toHaveLength(3);
    expect(reconcileWebUntisDeletionsMock.mock.calls[0]![1]).toEqual({ onlyIfUpsertExists: true });
    expect(reconcileWebUntisDeletionMock).not.toHaveBeenCalled();
    expect(queueTeamsRanksMock).toHaveBeenCalledTimes(1);
    expect(queueTeamsRanksMock.mock.calls[0]![0]).toHaveLength(2);
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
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

  it('batches class-access validation and post-commit side effects for 60 revoked yellow/red cards', async () => {
    state.existingCards = Array.from({ length: 60 }, (_, idx) => ({
      id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      pupilId: idx + 1,
      classId: (idx % 4) + 1,
      teacherId: 101,
      cardType: idx % 2 === 0 ? 'yellow' : 'red',
      note: 'Widerruf',
      createdAt: new Date(),
      revokedAt: null,
    }));

    const res = await postBulkRevoke({
      cardIds: state.existingCards.map((card) => String(card.id)),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().revokedCount).toBe(60);
    expect(getClassAccessMapMock).toHaveBeenCalledTimes(1);
    expect(getClassAccessMock).not.toHaveBeenCalled();
    expect(reconcileWebUntisDeletionsMock).toHaveBeenCalledTimes(1);
    expect(reconcileWebUntisDeletionsMock.mock.calls[0]![0]).toHaveLength(60);
    expect(reconcileWebUntisDeletionsMock.mock.calls[0]![1]).toEqual({ onlyIfUpsertExists: true });
    expect(reconcileWebUntisDeletionMock).not.toHaveBeenCalled();
    expect(queueTeamsRanksMock).toHaveBeenCalledTimes(1);
    expect(queueTeamsRanksMock.mock.calls[0]![0]).toHaveLength(60);
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('reuses the getTeacher cache and makes 0 users/teachers queries on cache hit during bulk-revoke', async () => {
    const { getTeacher, invalidateTeacherCache } = await import('../lib/guards.js');
    invalidateTeacherCache();
    // Warm the 30-second teacher cache (as prior requests in the same session do).
    const cachedTeacher = await getTeacher(101);
    expect(cachedTeacher?.shortName).toBe('MUE');
    state.userSelectCalls = 0;
    state.teacherSelectCalls = 0;

    state.existingCards = [
      { id: CARD_A, pupilId: 1, classId: 3, teacherId: 101, cardType: 'yellow', note: 'n1', createdAt: new Date(), revokedAt: null },
      { id: CARD_B, pupilId: 2, classId: 3, teacherId: 101, cardType: 'green', note: null, createdAt: new Date(), revokedAt: null },
    ];

    const res = await postBulkRevoke({ cardIds: [CARD_A, CARD_B] });

    expect(res.statusCode).toBe(200);
    expect(state.userSelectCalls).toBe(0);
    expect(state.teacherSelectCalls).toBe(0);
    expect(reconcileWebUntisDeletionsMock).toHaveBeenCalledTimes(1);
    expect(reconcileWebUntisDeletionsMock.mock.calls[0]![0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceId: CARD_A, teacherShort: 'MUE' }),
        expect.objectContaining({ sourceId: CARD_B, teacherShort: 'MUE' }),
      ]),
    );
  });
});
