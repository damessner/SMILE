import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const { database } = vi.hoisted(() => ({
  database: {
    rowsByTable: {} as Record<string, unknown[]>,
    select: vi.fn(),
  },
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');
  let source = '';
  const query: any = {
    from(table: unknown) {
      source = getTableName(table as never);
      return query;
    },
    innerJoin() {
      return query;
    },
    where() {
      return query;
    },
    orderBy() {
      return query;
    },
    limit(count: number) {
      return Promise.resolve((database.rowsByTable[source] ?? []).slice(0, count));
    },
    // biome-ignore lint/suspicious/noThenProperty: Drizzle query builder mock is intentionally thenable.
    then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
      return Promise.resolve(database.rowsByTable[source] ?? []).then(resolve, reject);
    },
  };

  database.select.mockImplementation(() => query);
  return { ...actual, db: database };
});

const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '3000',
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  STATISTICS_SCHOOL_WIDE: 'true',
  RUBRIC_ITEM_COUNT: '24',
  RANK_THRESHOLD_MEISTER: '20',
  RANK_THRESHOLD_GESELLE: '12',
  RANK_AGGREGATION: 'normalized',
};

let app: FastifyInstance | null = null;
let savedEnvironment: NodeJS.ProcessEnv;

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const Fastify = (await import('fastify')).default;
  const { statisticsRoutes } = await import('./statistics.js');
  app = Fastify({ logger: false });
  app.decorate('authenticate', async (request) => {
    request.authUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
    };
  });
  await app.register(statisticsRoutes, { prefix: '/api/statistics' });
  await app.ready();
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnvironment)) delete process.env[key];
  }
  Object.assign(process.env, savedEnvironment);
});

beforeEach(() => {
  vi.clearAllMocks();
  database.rowsByTable = {
    school_classes: [],
    observation_rounds: [],
    pupils: [],
    evaluations: [],
    evaluation_items: [],
    final_ranks: [],
    teachers: [],
    teaching_assignments: [],
    behavior_cards: [],
    timeout_incidents: [],
    pupil_behavior_actions: [],
    webuntis_sync_outbox: [],
  };
});

describe('GET /api/statistics/overview factual statistics dashboard', () => {
  it('includes the active config when there is no observation round', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });

    expect(response.statusCode).toBe(200);
    expect(response.json().rubricConfig).toEqual({
      meister: 20,
      geselle: 12,
      itemCount: 24,
      aggregation: 'normalized',
    });
    expect(response.json().round).toBeNull();
    expect(response.json().cardsSummary).toBeDefined();
    expect(response.json().cardsSummary.totals.green).toBe(0);
    expect(response.json().classBreakdown).toBeDefined();
    expect(response.json().meta).toEqual({ lastUntisSyncAt: null });
  });

  it('includes factual behavioral aggregates and pupilCardStats in a populated response', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.observation_rounds = [
      { id: 'round-1', createdAt: new Date('2026-10-01T00:00:00Z'), isLocked: false },
    ];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
      { id: 102, fullName: 'Ben Problem', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_cards = [
      {
        id: 'c1',
        pupilId: 101,
        classId: 10,
        cardType: 'green',
        createdAt: new Date('2026-11-02T08:00:00Z'),
        revokedAt: null,
      },
      {
        id: 'c2',
        pupilId: 102,
        classId: 10,
        cardType: 'yellow',
        createdAt: new Date('2026-11-03T09:00:00Z'),
        revokedAt: null,
      },
      {
        id: 'c3',
        pupilId: 102,
        classId: 10,
        cardType: 'yellow',
        createdAt: new Date('2026-11-04T10:00:00Z'),
        revokedAt: null,
      },
    ];
    database.rowsByTable.timeout_incidents = [
      {
        id: 't1',
        pupilId: 102,
        classId: 10,
        kind: 'timeout',
        sentAt: new Date('2026-11-05T11:00:00Z'),
        status: 'resolved',
      },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.rubricConfig).toEqual({
      meister: 20,
      geselle: 12,
      itemCount: 24,
      aggregation: 'normalized',
    });
    expect(data.pupils).toHaveLength(2);
    expect(data.pupils[0].fullName).toBe('Anna Muster');

    // Cards summary assertions
    expect(data.cardsSummary.totals.green).toBe(1);
    expect(data.cardsSummary.totals.yellow).toBe(2);
    expect(data.cardsSummary.totals.timeout).toBe(1);
    expect(data.cardsSummary.totals.total).toBe(4);

    // Class breakdown assertions
    expect(data.classBreakdown).toHaveLength(1);
    expect(data.classBreakdown[0].className).toBe('3a');
    expect(data.classBreakdown[0].green).toBe(1);
    expect(data.classBreakdown[0].yellow).toBe(2);
    expect(data.classBreakdown[0].timeout).toBe(1);

    // Pupil card stats assertions
    expect(data.pupilCardStats).toHaveLength(2);
    expect(data.pupilCardStats[0].fullName).toBe('Anna Muster');
    expect(data.pupilCardStats[0].green).toBe(1);
    expect(data.pupilCardStats[1].fullName).toBe('Ben Problem');
    expect(data.pupilCardStats[1].yellow).toBe(2);
    expect(data.pupilCardStats[1].timeout).toBe(1);

    // Behavior stage: Ben has timeout 1 (yellow 2, red 0) -> consequence stage -5
    expect(data.pupilCardStats[1].stage.level).toBe(-5);
    // Anna has green 1 -> positive stage 1
    expect(data.pupilCardStats[0].stage.level).toBe(1);
    expect(data.pupilCardStats[0].stage.title).toBeTruthy();
  });

  it('counts Cool-Downs once across totals, breakdown, and pupil stats even when both rows exist', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_cards = [
      {
        id: 'c1',
        pupilId: 101,
        classId: 10,
        cardType: 'cooldown',
        createdAt: new Date('2026-11-02T08:00:00Z'),
        revokedAt: null,
      },
    ];
    database.rowsByTable.timeout_incidents = [
      {
        id: 't1',
        pupilId: 101,
        classId: 10,
        kind: 'cooldown',
        sentAt: new Date('2026-11-02T08:00:00Z'),
        status: 'resolved',
      },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.cardsSummary.totals.cooldown).toBe(1);
    expect(data.cardsSummary.totals.total).toBe(1);
    expect(data.classBreakdown[0].cooldown).toBe(1);
    expect(data.classBreakdown[0].totalCards).toBe(1);
    expect(data.pupilCardStats[0].cooldown).toBe(1);
    expect(data.pupilCardStats[0].total).toBe(1);
  });

  it('includes lastAction, trend14d and lastUntisSyncAt in a populated response', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    const now = Date.now();
    const daysAgo = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000);
    database.rowsByTable.behavior_cards = [
      // 3 days ago -> current 14d window
      {
        id: 'c1',
        pupilId: 101,
        classId: 10,
        cardType: 'yellow',
        createdAt: daysAgo(3),
        revokedAt: null,
      },
      // 20 days ago -> previous 14d window
      {
        id: 'c2',
        pupilId: 101,
        classId: 10,
        cardType: 'green',
        createdAt: daysAgo(20),
        revokedAt: null,
      },
      // 40 days ago -> outside both windows
      {
        id: 'c3',
        pupilId: 101,
        classId: 10,
        cardType: 'red',
        createdAt: daysAgo(40),
        revokedAt: null,
      },
    ];
    database.rowsByTable.timeout_incidents = [
      {
        id: 't1',
        pupilId: 101,
        classId: 10,
        kind: 'timeout',
        sentAt: daysAgo(5),
        recordedAt: daysAgo(5),
        status: 'active',
      },
    ];
    database.rowsByTable.pupil_behavior_actions = [
      {
        pupilId: 101,
        stageLevel: -5,
        stageTitle: 'Mahnstufe 1',
        status: 'completed',
        actionDate: daysAgo(30),
        notes: 'alt',
        createdAt: daysAgo(30),
      },
      {
        pupilId: 101,
        stageLevel: -6,
        stageTitle: 'Mahnstufe 2',
        status: 'pending',
        actionDate: daysAgo(2),
        notes: 'neu',
        createdAt: daysAgo(2),
      },
    ];
    database.rowsByTable.webuntis_sync_outbox = [
      { updatedAt: daysAgo(10), status: 'done' },
      { updatedAt: daysAgo(1), status: 'done' },
      { updatedAt: daysAgo(0.5), status: 'failed' },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.pupilCardStats).toHaveLength(1);
    const stats = data.pupilCardStats[0];
    // current window: c1 (3d) + t1 (5d) = 2; previous window: c2 (20d) = 1
    expect(stats.trend14d).toEqual({ prev: 1, curr: 2, delta: 1 });
    // latest action wins, not the older one
    expect(stats.lastAction).toMatchObject({
      stageTitle: 'Mahnstufe 2',
      status: 'pending',
      notes: 'neu',
    });
    // only status='done' rows count, max updatedAt wins
    expect(new Date(data.meta.lastUntisSyncAt).getTime()).toBe(daysAgo(1).getTime());
  });

  it('reports lastAction null and a zero trend when a pupil has no actions or incidents', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.pupilCardStats[0].lastAction).toBeNull();
    expect(data.pupilCardStats[0].trend14d).toEqual({ prev: 0, curr: 0, delta: 0 });
  });
});
