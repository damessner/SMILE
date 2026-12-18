import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Direct regression tests for single-card endpoints:
 *   - POST /api/cards (yellow-alert issuance, red-card audits, actor guard order, side-effect order)
 *   - POST /api/cards/:id/revoke (error status codes, CARD_REVOKED audit payload, side-effect order)
 */
const CARD_ID = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  access: {} as Record<string, unknown>,
  pupil: { id: 22, classId: 2, fullName: 'Bert Beispiel', isArchived: false } as Record<
    string,
    unknown
  > | null,
  existingCard: null as Record<string, unknown> | null,
  behaviorTags: [] as Array<{
    id: string;
    targetType: string;
    label: string;
    isActive: boolean;
    sortOrder: number;
  }>,
  insertedCards: [] as Array<Record<string, unknown>>,
  insertedAudits: [] as Array<{ table: string | null; values: Record<string, unknown> }>,
  yellowCounts: [] as Array<{ pupilId: number; count: number }>,
  autoSyncCards: true,
  teacherShort: 'MUE',
  simulateConcurrentRevoke: false,
  callOrder: [] as string[],
}));

const broadcastMock = vi.hoisted(() =>
  vi.fn(() => {
    state.callOrder.push('broadcast');
  }),
);
const queueNotificationMock = vi.hoisted(() =>
  vi.fn(() => {
    state.callOrder.push('notification');
  }),
);
const queueWebUntisEventMock = vi.hoisted(() =>
  vi.fn(() => {
    state.callOrder.push('webuntis-event');
  }),
);
const queueWebUntisCorrectionMock = vi.hoisted(() =>
  vi.fn(() => {
    state.callOrder.push('webuntis-correction');
  }),
);
const reconcileWebUntisDeletionMock = vi.hoisted(() =>
  vi.fn(async () => {
    state.callOrder.push('webuntis-correction');
  }),
);
const queueTeamsRankMock = vi.hoisted(() =>
  vi.fn(() => {
    state.callOrder.push('teams-rank');
  }),
);

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: vi.fn(async () => state.access),
    findPupilInClass: vi.fn(async () => state.pupil),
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

  const dbApi = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table?: unknown) => ({
        where: () => {
          if (tableName(table) === 'users') {
            return {
              limit: async () => [{ webuntisAutoSyncCards: state.autoSyncCards }],
            };
          }
          if (tableName(table) === 'teachers') {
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
          return {
            limit: async () => (state.existingCard ? [state.existingCard] : []),
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const rows = Array.isArray(values) ? values : [values];
        if (tableName(table) === 'behavior_cards') {
          const created = rows.map((row) => {
            state.insertedCards.push(row);
            return {
              id: CARD_ID,
              revokedAt: null,
              createdAt: new Date('2026-11-17T08:00:00Z'),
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
            if (
              !state.existingCard ||
              state.existingCard.revokedAt ||
              state.simulateConcurrentRevoke
            ) {
              return [];
            }
            return [{ ...state.existingCard, ...values }];
          },
        }),
      }),
    }),
  };

  return {
    ...actual,
    db: {
      ...dbApi,
      transaction: async (fn: (tx: typeof dbApi) => Promise<unknown>) => fn(dbApi),
    },
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
  closeUserWebSockets: vi.fn(),
  resetLiveSyncForTests: vi.fn(),
}));
vi.mock('../lib/teams.js', () => ({ queueRedCardRankChange: queueTeamsRankMock }));
vi.mock('../lib/notification-events.js', () => ({
  queueClassEventNotification: queueNotificationMock,
}));
vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: queueWebUntisEventMock,
  queueWebUntisClassregEvents: vi.fn(),
  queueWebUntisClassregCorrection: queueWebUntisCorrectionMock,
  queueWebUntisClassregCorrections: vi.fn(),
  reconcileWebUntisClassregDeletion: reconcileWebUntisDeletionMock,
}));

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-single-card-tests',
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

function postCard(payload: Record<string, unknown>, cookie = cookieFor()) {
  return app.inject({
    method: 'POST',
    url: '/api/cards',
    headers: { cookie },
    payload,
  });
}

function postRevoke(cardId = CARD_ID, cookie = cookieFor()) {
  return app.inject({
    method: 'POST',
    url: `/api/cards/${cardId}/revoke`,
    headers: { cookie },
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
  state.insertedCards = [];
  state.insertedAudits = [];
  state.behaviorTags = [];
  state.yellowCounts = [];
  state.autoSyncCards = true;
  state.teacherShort = 'MUE';
  state.simulateConcurrentRevoke = false;
  state.callOrder = [];
  state.pupil = { id: 22, classId: 2, fullName: 'Bert Beispiel', isArchived: false };
  state.existingCard = {
    id: CARD_ID,
    pupilId: 22,
    classId: 2,
    teacherId: 101,
    cardType: 'yellow',
    note: 'Unterricht gestört',
    createdAt: new Date('2026-11-17T08:00:00Z'),
    revokedAt: null,
  };
  state.access = {
    classId: 2,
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
  broadcastMock.mockClear();
  queueNotificationMock.mockClear();
  queueWebUntisEventMock.mockClear();
  queueWebUntisCorrectionMock.mockClear();
  reconcileWebUntisDeletionMock.mockClear();
  queueTeamsRankMock.mockClear();
});

describe('POST /api/cards (single-card issuance regressions)', () => {
  it('triggers yellow alert when threshold is reached and runs post-commit side effects in exact order', async () => {
    state.yellowCounts = [{ pupilId: 22, count: configModule.config.yellowCardAlertThreshold }];

    const res = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'yellow',
      note: 'Wiederholte Störung',
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.alertTriggered).toBe(true);
    expect(body.card).toMatchObject({
      id: CARD_ID,
      pupilId: 22,
      classId: 2,
      cardType: 'yellow',
      note: 'Wiederholte Störung',
      tagLabel: null,
    });

    expect(state.callOrder).toEqual(['broadcast', 'notification', 'webuntis-event', 'teams-rank']);
    expect(broadcastMock).toHaveBeenCalledWith(
      2,
      expect.objectContaining({
        type: 'CARD_ISSUED',
        alertTriggered: true,
        card: expect.objectContaining({ id: CARD_ID }),
      }),
    );
    expect(queueNotificationMock).toHaveBeenCalledWith({
      type: 'yellow',
      classId: 2,
      pupilName: 'Bert Beispiel',
      teacherId: 101,
      note: 'Wiederholte Störung',
    });
    expect(queueWebUntisEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pupilId: 22,
        classId: 2,
        type: 'yellow',
        note: 'Wiederholte Störung',
        teacherUserId: 'teacher-1',
        teacherId: 101,
        teacherShort: 'MUE',
        pupilName: 'Bert Beispiel',
        allowServiceAccountFallback: true,
        sourceId: CARD_ID,
      }),
    );
    expect(queueTeamsRankMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pupilId: 22,
        classId: 2,
        actorTeacherId: 101,
        direction: 'issued',
        cardType: 'yellow',
        cardId: CARD_ID,
      }),
    );
  });

  it('sets alertTriggered false when yellow count is below threshold', async () => {
    state.yellowCounts = [{ pupilId: 22, count: configModule.config.yellowCardAlertThreshold - 1 }];

    const res = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'yellow',
      note: 'Erste Verwarnung',
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().alertTriggered).toBe(false);
    expect(state.callOrder).toEqual(['broadcast', 'notification', 'webuntis-event', 'teams-rank']);
  });

  it('requires justification for red cards and writes RED_CARD_ISSUED audit payload when valid', async () => {
    const invalidRes = await postCard({ pupilId: 22, classId: 2, cardType: 'red', note: '   ' });
    expect(invalidRes.statusCode).toBe(400);
    expect(state.insertedCards).toHaveLength(0);

    const validRes = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'red',
      note: 'Schwerer Vorfall',
    });

    expect(validRes.statusCode).toBe(201);
    expect(validRes.json().alertTriggered).toBe(false);
    expect(state.insertedAudits).toHaveLength(1);
    expect(state.insertedAudits[0]?.values).toMatchObject({
      actorId: 101,
      action: 'RED_CARD_ISSUED',
      entity: 'pupil',
      entityId: '22',
      payload: {
        classId: 2,
        tagId: null,
        tagLabel: null,
        note: 'Schwerer Vorfall',
        reason: 'Instant rank loss',
      },
    });
    expect(state.callOrder).toEqual(['broadcast', 'notification', 'webuntis-event', 'teams-rank']);
  });

  it('requires a free-text note for green and yellow cards and skips WebUntis unless opted in', async () => {
    const emptyGreen = await postCard({ pupilId: 22, classId: 2, cardType: 'green', note: '   ' });
    expect(emptyGreen.statusCode).toBe(400);
    const emptyYellow = await postCard({ pupilId: 22, classId: 2, cardType: 'yellow' });
    expect(emptyYellow.statusCode).toBe(400);

    state.autoSyncCards = false;
    const optedOutRes = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'green',
      note: 'Hilfsbereit in der Pause',
    });
    expect(optedOutRes.statusCode).toBe(201);
    expect(queueWebUntisEventMock).not.toHaveBeenCalled();

    state.autoSyncCards = true;
    const optedInRes = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'green',
      note: 'Sehr aufmerksam',
    });
    expect(optedInRes.statusCode).toBe(201);
    expect(queueWebUntisEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'green', pupilName: 'Bert Beispiel', teacherShort: 'MUE' }),
    );
  });

  it('accepts green and yellow cards with a valid tagId and empty note, forwarding tag label to WebUntis and notifications', async () => {
    const TAG_GREEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    state.behaviorTags = [
      {
        id: TAG_GREEN,
        targetType: 'green',
        label: 'Vorbildliches Engagement',
        isActive: true,
        sortOrder: 1,
      },
    ];
    state.autoSyncCards = true;

    const greenRes = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'green',
      note: '',
      tagId: TAG_GREEN,
    });
    expect(greenRes.statusCode).toBe(201);
    expect(greenRes.json().card).toMatchObject({
      cardType: 'green',
      note: null,
      tagId: TAG_GREEN,
      tagLabel: 'Vorbildliches Engagement',
    });
    expect(queueWebUntisEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'green',
        note: 'Vorbildliches Engagement',
      }),
    );
    expect(queueNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 'Vorbildliches Engagement',
      }),
    );

    const TAG_YELLOW = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    state.behaviorTags = [
      {
        id: TAG_YELLOW,
        targetType: 'yellow',
        label: 'Unterrichtsstörung',
        isActive: true,
        sortOrder: 1,
      },
    ];
    const yellowRes = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'yellow',
      tagId: TAG_YELLOW,
    });
    expect(yellowRes.statusCode).toBe(201);
    expect(yellowRes.json().card).toMatchObject({
      cardType: 'yellow',
      note: null,
      tagId: TAG_YELLOW,
      tagLabel: 'Unterrichtsstörung',
    });
  });

  it('still rejects red cards with an empty note even when a valid tagId is provided', async () => {
    const TAG_RED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    state.behaviorTags = [
      {
        id: TAG_RED,
        targetType: 'red',
        label: 'Körperliche Gewalt',
        isActive: true,
        sortOrder: 1,
      },
    ];

    const res = await postCard({
      pupilId: 22,
      classId: 2,
      cardType: 'red',
      note: '   ',
      tagId: TAG_RED,
    });
    expect(res.statusCode).toBe(400);
    expect(state.insertedCards).toHaveLength(0);
  });

  it('keeps hasPersistedTeacherActor after class and pupil checks in POST /api/cards', async () => {
    const noActorCookie = cookieFor({ teacherId: null });

    state.access = { ...state.access, exists: false };
    const missingClassRes = await postCard(
      { pupilId: 22, classId: 2, cardType: 'green', note: 'Mitarbeit' },
      noActorCookie,
    );
    expect(missingClassRes.statusCode).toBe(404);

    state.access = { ...state.access, exists: true };
    state.pupil = null;
    const missingPupilRes = await postCard(
      { pupilId: 22, classId: 2, cardType: 'green', note: 'Mitarbeit' },
      noActorCookie,
    );
    expect(missingPupilRes.statusCode).toBe(400);

    state.pupil = { id: 22, classId: 2, fullName: 'Bert Beispiel', isArchived: false };
    const missingActorRes = await postCard(
      { pupilId: 22, classId: 2, cardType: 'green', note: 'Mitarbeit' },
      noActorCookie,
    );
    expect(missingActorRes.statusCode).toBe(503);
    expect(missingActorRes.json().code).toBe('SYSTEM_ACTOR_NOT_CONFIGURED');
  });
});

describe('POST /api/cards/:id/revoke (single-card revocation regressions)', () => {
  it('revokes a yellow card, writes CARD_REVOKED audit without bulk flag, and runs side effects in order', async () => {
    const res = await postRevoke();

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.card.id).toBe(CARD_ID);
    expect(body.card.revokedBy).toBe(101);

    expect(state.insertedAudits).toHaveLength(1);
    expect(state.insertedAudits[0]?.values).toEqual({
      actorId: 101,
      action: 'CARD_REVOKED',
      entity: 'pupil',
      entityId: '22',
      payload: {
        cardId: CARD_ID,
        cardType: 'yellow',
        wasIssuer: true,
      },
    });

    expect(state.callOrder).toEqual(['broadcast', 'webuntis-correction', 'teams-rank']);
    expect(broadcastMock).toHaveBeenCalledWith(2, {
      type: 'CARD_REVOKED',
      cardId: CARD_ID,
      pupilId: 22,
    });
    expect(reconcileWebUntisDeletionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pupilId: 22,
        classId: 2,
        type: 'yellow',
        note: 'Unterricht gestört',
        occurredAt: new Date('2026-11-17T08:00:00Z'),
        teacherUserId: 'teacher-1',
        sourceId: CARD_ID,
      }),
      { onlyIfUpsertExists: true },
    );
    expect(queueTeamsRankMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pupilId: 22,
        classId: 2,
        actorTeacherId: 101,
        direction: 'revoked',
        cardType: 'yellow',
        cardId: CARD_ID,
      }),
    );
  });

  it('reconciles WebUntis and skips Teams syncs when revoking a green card', async () => {
    state.existingCard = { ...state.existingCard, cardType: 'green', note: 'Lob' };

    const res = await postRevoke();

    expect(res.statusCode).toBe(200);
    expect(state.callOrder).toEqual(['broadcast', 'webuntis-correction']);
    expect(reconcileWebUntisDeletionMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'green', sourceId: CARD_ID }),
      { onlyIfUpsertExists: true },
    );
    expect(queueTeamsRankMock).not.toHaveBeenCalled();
  });

  it('allows KV to revoke another teacher card and records wasIssuer false', async () => {
    state.existingCard = { ...state.existingCard, teacherId: 999 };
    state.access = { ...state.access, isKv: true };

    const res = await postRevoke();

    expect(res.statusCode).toBe(200);
    expect(state.insertedAudits[0]?.values.payload).toEqual({
      cardId: CARD_ID,
      cardType: 'yellow',
      wasIssuer: false,
    });
  });

  it('returns exact status codes and singular German error messages for invalid revocation states', async () => {
    const badIdRes = await postRevoke('not-a-uuid');
    expect(badIdRes.statusCode).toBe(400);
    expect(badIdRes.json().error).toBe('Ungültige Karten-ID.');

    state.existingCard = null;
    const missingRes = await postRevoke();
    expect(missingRes.statusCode).toBe(404);
    expect(missingRes.json().error).toBe('Karte nicht gefunden');

    state.existingCard = {
      id: CARD_ID,
      pupilId: 22,
      classId: 2,
      teacherId: 101,
      cardType: 'yellow',
      note: null,
      createdAt: new Date('2026-11-17T08:00:00Z'),
      revokedAt: new Date('2026-11-17T09:00:00Z'),
    };
    const alreadyRevokedRes = await postRevoke();
    expect(alreadyRevokedRes.statusCode).toBe(400);
    expect(alreadyRevokedRes.json().error).toBe('Diese Karte wurde bereits zurückgezogen.');

    state.existingCard = { ...state.existingCard, teacherId: 999, revokedAt: null };
    const forbiddenRes = await postRevoke();
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json().error).toBe(
      'Nur die ausstellende Lehrperson, der Klassenvorstand oder die Schulleitung kann diese Karte zurückziehen.',
    );

    state.existingCard = { ...state.existingCard, teacherId: 101 };
    state.simulateConcurrentRevoke = true;
    const conflictRes = await postRevoke();
    expect(conflictRes.statusCode).toBe(400);
    expect(conflictRes.json().error).toBe(
      'Diese Karte wurde soeben von jemand anderem zurückgezogen.',
    );
    expect(broadcastMock).not.toHaveBeenCalled();
  });
});
