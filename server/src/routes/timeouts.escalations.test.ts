import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FastifyInstance } from 'fastify';

/**
 * PATCH /api/timeouts/escalations — pins contact-attempt accounting rules:
 * - `logContactAttempt: true` is ignored when `nextChannel` is null.
 * - First attempt is recorded when `contactAttempts === 0` and a channel is newly set.
 * - Repeated note/schedule saves (`logContactAttempt: false`) leave `contactAttempts`
 *   and `parentContactedAt` untouched when an attempt was already recorded.
 * - Explicit `logContactAttempt: true` with a channel increments `contactAttempts`
 *   and refreshes `parentContactedAt`.
 */

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

const {
  selectQueue,
  dbInsertValuesMock,
  isSchoolLeaderMock,
  getPupilMock,
  broadcastMock,
  queueNotificationMock,
} = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  dbInsertValuesMock: vi.fn((_row?: unknown) => undefined),
  isSchoolLeaderMock: vi.fn(async () => true),
  getPupilMock: vi.fn(async (pupilId: number) => ({
    id: pupilId,
    classId: 3,
    fullName: 'Lukas Berger',
  })),
  broadcastMock: vi.fn(async (_classId: number, _message: unknown) => undefined),
  queueNotificationMock: vi.fn((_input: unknown) => undefined),
}));

function makeChain(result: unknown) {
  const p: any = Promise.resolve(result);
  p.from = () => p;
  p.where = () => p;
  p.limit = () => p;
  p.orderBy = () => p;
  p.onConflictDoUpdate = () => p;
  p.onConflictDoNothing = () => p;
  p.returning = () => p;
  return p;
}

const dbMock: any = {
  select: vi.fn(() => makeChain(selectQueue.shift() ?? [])),
  insert: vi.fn(() => ({
    values: vi.fn((row: unknown) => {
      dbInsertValuesMock(row);
      return makeChain([row]);
    }),
  })),
};
dbMock.transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(dbMock));

vi.mock('../db/index.js', () => ({
  getPool: vi.fn(() => ({ query: vi.fn(async () => ({ rows: [] })) })),
  db: dbMock,
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getPupil: getPupilMock,
    isSchoolLeader: isSchoolLeaderMock,
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
}));

vi.mock('../lib/notification-events.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/notification-events.js')>();
  return {
    ...actual,
    queueTimeoutEscalationUpdateNotification: queueNotificationMock,
  };
});

let app: FastifyInstance | null = null;
const leaderUser = {
  id: 'u-leader',
  username: 'dir',
  role: 'admin' as const,
  teacherId: 7,
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { timeoutRoutes } = await import('./timeouts.js');
  const Fastify = (await import('fastify')).default;
  app = Fastify();
  app.decorate('authenticate', async (request: any) => {
    request.authUser = leaderUser;
  });
  await app.register(timeoutRoutes, { prefix: '/api/timeouts' });
  await app.ready();

  for (const key of Object.keys(process.env)) {
    if (!(key in TEST_ENV)) delete process.env[key];
  }
  Object.assign(process.env, saved);
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  selectQueue.length = 0;
  isSchoolLeaderMock.mockResolvedValue(true);
});

const patchEscalation = (payload: Record<string, unknown>) =>
  app!.inject({
    method: 'PATCH',
    url: '/api/timeouts/escalations',
    payload,
  });

describe('PATCH /api/timeouts/escalations contact attempt accounting', () => {
  it('ignores logContactAttempt: true when nextChannel is null', async () => {
    selectQueue.push(
      [{ count: 3 }],
      [
        {
          id: 'esc-1',
          pupilId: 10,
          milestoneCount: 3,
          status: 'open',
          contactChannel: null,
          contactAttempts: 0,
          parentContactedAt: null,
          scheduledFor: null,
          notes: null,
        },
      ],
    );

    const res = await patchEscalation({
      pupilId: 10,
      milestoneCount: 3,
      contactChannel: null,
      logContactAttempt: true,
      notes: 'Nur Notiz ohne Kanal',
    });

    expect(res.statusCode).toBe(200);
    const inserted = dbInsertValuesMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(inserted.contactAttempts).toBe(0);
    expect(inserted.parentContactedAt).toBeNull();
  });

  it('records the first attempt when contactAttempts is 0 and a channel is newly set with logContactAttempt: false', async () => {
    selectQueue.push(
      [{ count: 3 }],
      [
        {
          id: 'esc-1',
          pupilId: 10,
          milestoneCount: 3,
          status: 'open',
          contactChannel: null,
          contactAttempts: 0,
          parentContactedAt: null,
          scheduledFor: null,
          notes: null,
        },
      ],
    );

    const res = await patchEscalation({
      pupilId: 10,
      milestoneCount: 3,
      contactChannel: 'phone',
      logContactAttempt: false,
      notes: 'Mutter erreicht',
    });

    expect(res.statusCode).toBe(200);
    const inserted = dbInsertValuesMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(inserted.contactAttempts).toBe(1);
    expect(inserted.parentContactedAt).toBeInstanceOf(Date);
  });

  it('keeps contactAttempts and parentContactedAt unchanged when saving notes with logContactAttempt: false on an already-contacted escalation', async () => {
    const initialContactedAt = new Date('2026-12-11T09:15:00.000Z');
    selectQueue.push(
      [{ count: 3 }],
      [
        {
          id: 'esc-1',
          pupilId: 10,
          milestoneCount: 3,
          status: 'contact_pending',
          contactChannel: 'phone',
          contactAttempts: 1,
          parentContactedAt: initialContactedAt,
          scheduledFor: null,
          notes: 'Alte Notiz',
        },
      ],
    );

    const res = await patchEscalation({
      pupilId: 10,
      milestoneCount: 3,
      contactChannel: 'phone',
      logContactAttempt: false,
      notes: 'Aktualisierte Notiz',
    });

    expect(res.statusCode).toBe(200);
    const inserted = dbInsertValuesMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(inserted.contactAttempts).toBe(1);
    expect(inserted.parentContactedAt).toBe(initialContactedAt);
  });

  it('increments contactAttempts and updates parentContactedAt when logContactAttempt: true with a non-null channel', async () => {
    const initialContactedAt = new Date('2026-12-11T09:15:00.000Z');
    selectQueue.push(
      [{ count: 3 }],
      [
        {
          id: 'esc-1',
          pupilId: 10,
          milestoneCount: 3,
          status: 'contact_pending',
          contactChannel: 'phone',
          contactAttempts: 1,
          parentContactedAt: initialContactedAt,
          scheduledFor: null,
          notes: 'Erster Versuch',
        },
      ],
    );

    const res = await patchEscalation({
      pupilId: 10,
      milestoneCount: 3,
      contactChannel: 'phone',
      logContactAttempt: true,
      notes: 'Zweiter Anrufversuch',
    });

    expect(res.statusCode).toBe(200);
    const inserted = dbInsertValuesMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(inserted.contactAttempts).toBe(2);
    expect(inserted.parentContactedAt).toBeInstanceOf(Date);
    expect(inserted.parentContactedAt).not.toBe(initialContactedAt);
  });
});
