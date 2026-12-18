import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

interface RecordedQuery {
  method: 'select' | 'selectDistinctOn';
  distinctOn: unknown[] | null;
  table: string;
  hasWhere: boolean;
  orderByArgs: unknown[];
  limitCount: number | null;
}

const { database } = vi.hoisted(() => ({
  database: {
    rowsByTable: {} as Record<string, unknown[]>,
    queries: [] as RecordedQuery[],
    onQuery: null as null | ((record: RecordedQuery) => Promise<void> | void),
    select: vi.fn(),
    selectDistinctOn: vi.fn(),
  },
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');

  function makeQuery(method: 'select' | 'selectDistinctOn', distinctOn: unknown[] | null) {
    const record: RecordedQuery = {
      method,
      distinctOn,
      table: '',
      hasWhere: false,
      orderByArgs: [],
      limitCount: null,
    };

    const resolveRows = async (): Promise<unknown[]> => {
      database.queries.push(record);
      if (database.onQuery) {
        await database.onQuery(record);
      }
      let rows = [...(database.rowsByTable[record.table] ?? [])];

      if (record.table === 'webuntis_sync_outbox' && record.hasWhere) {
        rows = rows.filter((r: any) => r.status === 'done');
        if (record.orderByArgs.length > 0) {
          rows.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        }
      }

      if (record.table === 'pupil_behavior_actions' && record.method === 'selectDistinctOn') {
        if (record.orderByArgs.length >= 3) {
          rows.sort((a: any, b: any) => {
            if (a.pupilId !== b.pupilId) return a.pupilId - b.pupilId;
            const d = new Date(b.actionDate).getTime() - new Date(a.actionDate).getTime();
            if (d !== 0) return d;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });
        }
        const seen = new Set<unknown>();
        rows = rows.filter((r: any) => {
          if (seen.has(r.pupilId)) return false;
          seen.add(r.pupilId);
          return true;
        });
      }

      if (record.limitCount !== null) {
        rows = rows.slice(0, record.limitCount);
      }
      return rows;
    };

    const query: any = {
      from(table: unknown) {
        record.table = getTableName(table as never);
        return query;
      },
      innerJoin() {
        return query;
      },
      where() {
        record.hasWhere = true;
        return query;
      },
      orderBy(...args: unknown[]) {
        record.orderByArgs = args;
        return query;
      },
      limit(count: number) {
        record.limitCount = count;
        return resolveRows();
      },
      then(resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) {
        return resolveRows().then(resolve, reject);
      },
    };
    return query;
  }

  database.select.mockImplementation(() => makeQuery('select', null));
  database.selectDistinctOn.mockImplementation((cols: unknown[]) =>
    makeQuery('selectDistinctOn', cols),
  );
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
  database.queries = [];
  database.onQuery = null;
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
    expect(response.json().meta).toEqual({ lastUntisSyncAt: null, dateRange: null });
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
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date('2026-11-02T08:00:00Z'), revokedAt: null },
      { id: 'c2', pupilId: 102, classId: 10, cardType: 'yellow', createdAt: new Date('2026-11-03T09:00:00Z'), revokedAt: null },
      { id: 'c3', pupilId: 102, classId: 10, cardType: 'yellow', createdAt: new Date('2026-11-04T10:00:00Z'), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      { id: 't1', pupilId: 102, classId: 10, kind: 'timeout', sentAt: new Date('2026-11-05T11:00:00Z'), status: 'resolved' },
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
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'cooldown', createdAt: new Date('2026-11-02T08:00:00Z'), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      { id: 't1', pupilId: 101, classId: 10, kind: 'cooldown', sentAt: new Date('2026-11-02T08:00:00Z'), status: 'resolved' },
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
      // 3 days ago -> current 14d window (negative)
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'yellow', createdAt: daysAgo(3), revokedAt: null },
      // 2 days ago -> green card must NOT count toward negative incident trend14d
      { id: 'c-green', pupilId: 101, classId: 10, cardType: 'green', createdAt: daysAgo(2), revokedAt: null },
      // 4 days ago -> cooldown duplicate must NOT count toward negative incident trend14d
      { id: 'c-cd', pupilId: 101, classId: 10, cardType: 'cooldown', createdAt: daysAgo(4), revokedAt: null },
      // 20 days ago -> previous 14d window (negative)
      { id: 'c2', pupilId: 101, classId: 10, cardType: 'red', createdAt: daysAgo(20), revokedAt: null },
      // 40 days ago -> outside both windows
      { id: 'c3', pupilId: 101, classId: 10, cardType: 'red', createdAt: daysAgo(40), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      { id: 't1', pupilId: 101, classId: 10, kind: 'timeout', sentAt: daysAgo(5), recordedAt: daysAgo(5), status: 'active' },
      { id: 't-cd', pupilId: 101, classId: 10, kind: 'cooldown', sentAt: daysAgo(4), recordedAt: daysAgo(4), status: 'resolved' },
    ];
    database.rowsByTable.pupil_behavior_actions = [
      { pupilId: 101, stageLevel: -5, stageTitle: 'Mahnstufe 1', status: 'completed', actionDate: daysAgo(30), notes: 'alt', createdAt: daysAgo(30) },
      { pupilId: 101, stageLevel: -6, stageTitle: 'Mahnstufe 2', status: 'pending', actionDate: daysAgo(2), notes: 'neu', createdAt: daysAgo(2) },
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
    // current window: c1 (yellow, 3d) + t1 (timeout, 5d) = 2; previous window: c2 (red, 20d) = 1.
    // Green card (c-green) and Cool-Down pair (c-cd + t-cd) are excluded.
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

  it('shows trend14d = 0 for a pupil with only new green cards and Cool-Downs', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Hannah Moser', classId: 10, className: '3a', grade: 3 },
    ];
    const now = Date.now();
    const daysAgo = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000);
    database.rowsByTable.behavior_cards = [
      { id: 'g1', pupilId: 101, classId: 10, cardType: 'green', createdAt: daysAgo(1), revokedAt: null },
      { id: 'g2', pupilId: 101, classId: 10, cardType: 'green', createdAt: daysAgo(2), revokedAt: null },
      { id: 'cd-card', pupilId: 101, classId: 10, cardType: 'cooldown', createdAt: daysAgo(3), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      { id: 'cd-inc', pupilId: 101, classId: 10, kind: 'cooldown', sentAt: daysAgo(3), recordedAt: daysAgo(3), status: 'resolved' },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.pupilCardStats[0]).toMatchObject({ green: 2, cooldown: 1, total: 3 });
    expect(data.pupilCardStats[0].trend14d).toEqual({ prev: 0, curr: 0, delta: 0 });
  });

  it('computes trend14d.prev across the preceding 14 days on short date ranges while keeping KPI totals bounded', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Jonas Berger', classId: 10, className: '3a', grade: 3 },
    ];
    // Short 7-day range ("Diese Woche"): 2026-12-07 .. 2026-12-13
    // trendAnchorMs = 2026-12-13 23:59:59.999
    // curr 14d window: (2026-11-29 23:59:59.999, 2026-12-13 23:59:59.999]
    // prev 14d window: (2026-11-15 23:59:59.999, 2026-11-29 23:59:59.999]
    database.rowsByTable.behavior_cards = [
      // Inside selected week + curr 14d
      { id: 'c-week', pupilId: 101, classId: 10, cardType: 'yellow', createdAt: new Date(2026, 11, 10, 9, 0, 0), revokedAt: null },
      // Before selected week, inside prev 14d
      { id: 'c-prev-1', pupilId: 101, classId: 10, cardType: 'yellow', createdAt: new Date(2026, 10, 20, 9, 0, 0), revokedAt: null },
      { id: 'c-prev-2', pupilId: 101, classId: 10, cardType: 'red', createdAt: new Date(2026, 10, 25, 10, 0, 0), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      // Before selected week, inside prev 14d
      { id: 't-prev', pupilId: 101, classId: 10, kind: 'timeout', sentAt: new Date(2026, 10, 22, 11, 0, 0), recordedAt: new Date(2026, 10, 22, 11, 0, 0), status: 'resolved' },
    ];

    const response = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=2026-12-07&endDate=2026-12-13',
    });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    // KPI totals stay strictly bounded to 2026-12-07..2026-12-13 (only c-week)
    expect(data.cardsSummary.totals).toMatchObject({ yellow: 1, red: 0, timeout: 0, total: 1 });
    expect(data.pupilCardStats[0]).toMatchObject({ yellow: 1, red: 0, timeout: 0, total: 1 });
    // trend14d still compares curr (1) against prev (3) -> delta = -2
    expect(data.pupilCardStats[0].trend14d).toEqual({ prev: 3, curr: 1, delta: -2 });
  });

  it('counts all date-filtered tagged pupil_behavior_actions in tagBreakdown separately from lastAction', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Lukas Gruber', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_tags = [
      { id: 'tag-eltern', targetType: 'stage_action', label: 'Elterngespräch', isActive: true, sortOrder: 1 },
    ];
    database.rowsByTable.pupil_behavior_actions = [
      // Two tagged actions for the SAME pupil inside the active range -> both must count
      { id: 'a1', pupilId: 101, stageLevel: -5, stageTitle: 'Stufe 1', status: 'completed', actionDate: new Date(2026, 11, 8, 9, 0, 0), tagId: 'tag-eltern', notes: 'Erstgespräch', createdAt: new Date(2026, 11, 8, 9, 0, 0) },
      { id: 'a2', pupilId: 101, stageLevel: -6, stageTitle: 'Stufe 2', status: 'pending', actionDate: new Date(2026, 11, 11, 10, 0, 0), tagId: 'tag-eltern', notes: 'Folgegespräch', createdAt: new Date(2026, 11, 11, 10, 0, 0) },
      // Tagged action outside the active range -> excluded from tagBreakdown
      { id: 'a-old', pupilId: 101, stageLevel: -4, stageTitle: 'Alt', status: 'completed', actionDate: new Date(2026, 9, 1, 9, 0, 0), tagId: 'tag-eltern', notes: 'Alt', createdAt: new Date(2026, 9, 1, 9, 0, 0) },
    ];

    const response = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=2026-12-07&endDate=2026-12-13',
    });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.tagBreakdown).toEqual([
      {
        tagId: 'tag-eltern',
        label: 'Elterngespräch',
        targetType: 'stage_action',
        isActive: true,
        count: 2,
      },
    ]);
  });

  it('preserves ordering and zero-entry classes/pupils across pre-indexed maps', async () => {
    database.rowsByTable.school_classes = [
      { id: 10, name: '1a', grade: 1 },
      { id: 20, name: '2a', grade: 2 },
      { id: 30, name: '3a', grade: 3 },
    ];
    database.rowsByTable.observation_rounds = [
      { id: 'round-1', createdAt: new Date('2026-10-01T00:00:00Z'), isLocked: false },
    ];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Eins', classId: 10, className: '1a', grade: 1 },
      { id: 102, fullName: 'Ben Eins', classId: 10, className: '1a', grade: 1 },
      { id: 201, fullName: 'Clara Zwei', classId: 20, className: '2a', grade: 2 },
    ];
    database.rowsByTable.behavior_cards = [
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date('2026-11-02T08:00:00Z'), revokedAt: null },
      { id: 'c2', pupilId: 201, classId: 20, cardType: 'red', createdAt: new Date('2026-11-03T09:00:00Z'), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      { id: 't1', pupilId: 201, classId: 20, kind: 'timeout', sentAt: new Date('2026-11-04T10:00:00Z'), status: 'resolved' },
    ];
    database.rowsByTable.teaching_assignments = [
      { classId: 10, subjectCode: 'PH', subjectName: 'Physik' },
      { classId: 10, subjectCode: 'E', subjectName: 'Englisch' },
      { classId: 10, subjectCode: 'D', subjectName: 'Deutsch' },
      { classId: 10, subjectCode: 'M', subjectName: 'Mathematik' },
    ];
    database.rowsByTable.evaluations = [
      { id: 'ev-1', pupilId: 101, classId: 10, subjectCode: 'BO', teacherId: 1, updatedAt: new Date('2026-11-02T08:00:00Z') },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });
    const data = response.json();

    expect(response.statusCode).toBe(200);

    // Class breakdown preserves class ordering and handles empty class 3a cleanly
    expect(data.classBreakdown.map((c: { className: string }) => c.className)).toEqual(['1a', '2a', '3a']);
    expect(data.classBreakdown[0]).toMatchObject({ pupilCount: 2, green: 1, red: 0, timeout: 0, totalCards: 1 });
    expect(data.classBreakdown[1]).toMatchObject({ pupilCount: 1, green: 0, red: 1, timeout: 1, totalCards: 2 });
    expect(data.classBreakdown[2]).toMatchObject({ pupilCount: 0, green: 0, red: 0, timeout: 0, totalCards: 0 });

    // Pupil card stats preserve pupil ordering and handle pupil 102 with zero cards/timeouts
    expect(data.pupilCardStats.map((p: { id: number }) => p.id)).toEqual([101, 102, 201]);
    expect(data.pupilCardStats[0]).toMatchObject({ green: 1, total: 1 });
    expect(data.pupilCardStats[1]).toMatchObject({ green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0, total: 0 });
    expect(data.pupilCardStats[2]).toMatchObject({ red: 1, timeout: 1, total: 2 });

    // Subject results keep D, M, E, then alphabetical ordering including unassigned evaluation subject BO
    const annaSubjects = data.pupils[0].subjectResults.map((s: { subjectCode: string }) => s.subjectCode);
    expect(annaSubjects).toEqual(['D', 'M', 'E', 'BO', 'PH']);
  });

  it('bounds webuntis_sync_outbox with orderBy and limit(1) and picks the newest done row', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    const older = new Date('2026-10-01T08:00:00Z');
    const newest = new Date('2026-11-15T12:30:00Z');
    const failedNewer = new Date('2026-11-16T09:00:00Z');
    database.rowsByTable.webuntis_sync_outbox = [
      { updatedAt: older, status: 'done' },
      { updatedAt: newest, status: 'done' },
      { updatedAt: failedNewer, status: 'failed' },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });

    expect(response.statusCode).toBe(200);
    expect(new Date(response.json().meta.lastUntisSyncAt).getTime()).toBe(newest.getTime());

    const outboxQuery = database.queries.find((q) => q.table === 'webuntis_sync_outbox');
    expect(outboxQuery).toBeDefined();
    expect(outboxQuery!.hasWhere).toBe(true);
    expect(outboxQuery!.orderByArgs.length).toBeGreaterThanOrEqual(1);
    expect(outboxQuery!.limitCount).toBe(1);
  });

  it('uses selectDistinctOn with (pupilId, actionDate DESC, createdAt DESC) tie-breaking for pupil_behavior_actions', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    const sameActionDate = new Date('2026-11-10T00:00:00Z');
    database.rowsByTable.pupil_behavior_actions = [
      {
        pupilId: 101,
        stageLevel: -5,
        stageTitle: 'Mahnstufe 1',
        status: 'completed',
        actionDate: sameActionDate,
        notes: 'earlier-created',
        createdAt: new Date('2026-11-10T08:00:00Z'),
      },
      {
        pupilId: 101,
        stageLevel: -6,
        stageTitle: 'Mahnstufe 2',
        status: 'pending',
        actionDate: sameActionDate,
        notes: 'later-created-tiebreaker',
        createdAt: new Date('2026-11-10T14:00:00Z'),
      },
    ];

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });

    expect(response.statusCode).toBe(200);
    expect(response.json().pupilCardStats[0].lastAction).toMatchObject({
      stageLevel: -6,
      stageTitle: 'Mahnstufe 2',
      status: 'pending',
      notes: 'later-created-tiebreaker',
    });

    const actionsQuery = database.queries.find((q) => q.table === 'pupil_behavior_actions');
    expect(actionsQuery).toBeDefined();
    expect(actionsQuery!.method).toBe('selectDistinctOn');
    expect(actionsQuery!.distinctOn).toHaveLength(1);
    expect(actionsQuery!.orderByArgs).toHaveLength(3);
  });

  it('executes independent queries concurrently across Waves 1, 2, and 3', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.observation_rounds = [
      { id: 'round-1', createdAt: new Date('2026-10-01T00:00:00Z'), isLocked: false },
    ];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.evaluations = [
      { id: 'eval-1', pupilId: 101, classId: 10, roundId: 'round-1', subjectCode: 'D', teacherId: 1 },
    ];

    // Barrier per wave: every query in a wave must START before any query in that wave resolves.
    // If any query in Waves 1, 2, or 3 is awaited sequentially, its barrier never releases and the test fails.
    const waves: Array<Set<string>> = [
      new Set(['webuntis_sync_outbox', 'school_classes', 'observation_rounds']),
      new Set(['pupils', 'behavior_cards', 'timeout_incidents', 'teaching_assignments', 'teachers']),
      new Set(['pupil_behavior_actions', 'final_ranks', 'evaluations', 'evaluation_items']),
    ];

    const startedInWave = waves.map(() => new Set<string>());
    const resolvers = waves.map(() => [] as Array<() => void>);

    database.onQuery = (record) => {
      const waveIdx = waves.findIndex((w) => w.has(record.table));
      if (waveIdx === -1) return;
      startedInWave[waveIdx]!.add(record.table);
      if (startedInWave[waveIdx]!.size === waves[waveIdx]!.size) {
        const toRelease = resolvers[waveIdx]!.splice(0);
        for (const release of toRelease) release();
        return;
      }
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `Wave ${waveIdx + 1} did not start all queries concurrently. Started: [${[...startedInWave[waveIdx]!].join(', ')}], expected: [${[...waves[waveIdx]!].join(', ')}]`,
            ),
          );
        }, 500);
        resolvers[waveIdx]!.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    };

    const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });

    expect(response.statusCode).toBe(200);
    expect([...startedInWave[0]!].sort()).toEqual([...waves[0]!].sort());
    expect([...startedInWave[1]!].sort()).toEqual([...waves[1]!].sort());
    expect([...startedInWave[2]!].sort()).toEqual([...waves[2]!].sort());
  });

  it('reuses school_classes without querying it twice when statisticsSchoolWide is false', async () => {
    const { config } = await import('../config.js');
    const { invalidateTeacherCache } = await import('../lib/guards.js');
    invalidateTeacherCache();

    const prevSchoolWide = config.statisticsSchoolWide;
    (config as { statisticsSchoolWide: boolean }).statisticsSchoolWide = false;

    try {
      database.rowsByTable.teachers = [
        { id: 1, shortName: 'MUS', fullName: 'Max Muster (MUS)', active: true },
      ];
      database.rowsByTable.teaching_assignments = [
        { classId: 10, subjectCode: 'D', subjectName: 'Deutsch' },
      ];
      database.rowsByTable.school_classes = [
        { id: 10, name: '3a', grade: 3, headTeacher1: 'Other (OTH)', headTeacher2: null },
        { id: 11, name: '3b', grade: 3, headTeacher1: 'Max Muster (MUS)', headTeacher2: null },
        { id: 12, name: '4a', grade: 4, headTeacher1: 'Other (OTH)', headTeacher2: null },
      ];

      const response = await app!.inject({ method: 'GET', url: '/api/statistics/overview' });

      expect(response.statusCode).toBe(200);
      const data = response.json();
      // Teacher 1 has class 10 via teaching_assignments and class 11 as homeroom teacher (KV)
      expect(data.classes).toEqual([
        { id: 10, name: '3a', grade: 3 },
        { id: 11, name: '3b', grade: 3 },
      ]);
      expect(data.scope).toEqual({
        restricted: true,
        schoolWide: false,
        classIds: [10, 11],
      });

      const schoolClassQueries = database.queries.filter((q) => q.table === 'school_classes');
      expect(schoolClassQueries).toHaveLength(1);
    } finally {
      (config as { statisticsSchoolWide: boolean }).statisticsSchoolWide = prevSchoolWide;
      invalidateTeacherCache();
    }
  });

  it('filters cardsSummary, classBreakdown, and pupilCardStats by inclusive startDate and endDate', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
      { id: 102, fullName: 'Ben Problem', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_cards = [
      // Before range (Sept 30) -> excluded
      { id: 'c-before', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date(2026, 8, 30, 23, 59, 59, 999), revokedAt: null },
      // Start boundary (Oct 1 00:00) -> included
      { id: 'c-start', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date(2026, 9, 1, 0, 0, 0, 0), revokedAt: null },
      // Inside range (Oct 15 09:50) -> included
      { id: 'c-mid', pupilId: 102, classId: 10, cardType: 'yellow', createdAt: new Date(2026, 9, 15, 9, 50, 0, 0), revokedAt: null },
      // End boundary (Oct 31 23:59:59.999) -> included
      { id: 'c-end', pupilId: 102, classId: 10, cardType: 'red', createdAt: new Date(2026, 9, 31, 23, 59, 59, 999), revokedAt: null },
      // After range (Nov 1 00:00) -> excluded
      { id: 'c-after', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date(2026, 10, 1, 0, 0, 0, 0), revokedAt: null },
    ];
    database.rowsByTable.timeout_incidents = [
      // Before range -> excluded
      { id: 't-before', pupilId: 102, classId: 10, kind: 'timeout', sentAt: new Date(2026, 8, 25, 10, 0, 0, 0), status: 'resolved' },
      // Inside range (Oct 20 10:00) -> included
      { id: 't-mid', pupilId: 102, classId: 10, kind: 'timeout', sentAt: new Date(2026, 9, 20, 10, 0, 0, 0), status: 'resolved' },
      // After range -> excluded
      { id: 't-after', pupilId: 102, classId: 10, kind: 'timeout', sentAt: new Date(2026, 10, 2, 10, 0, 0, 0), status: 'resolved' },
    ];

    const response = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?classId=10&startDate=2026-10-01&endDate=2026-10-31',
    });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.meta.dateRange).toEqual({ startDate: '2026-10-01', endDate: '2026-10-31' });
    expect(data.cardsSummary.totals).toEqual({
      green: 1,
      yellow: 1,
      red: 1,
      cooldown: 0,
      timeout: 1,
      total: 4,
    });
    expect(data.classBreakdown[0]).toMatchObject({
      classId: 10,
      green: 1,
      yellow: 1,
      red: 1,
      timeout: 1,
      totalCards: 4,
    });
    const anna = data.pupilCardStats.find((p: { id: number }) => p.id === 101);
    const ben = data.pupilCardStats.find((p: { id: number }) => p.id === 102);
    expect(anna).toMatchObject({ green: 1, yellow: 0, red: 0, timeout: 0, total: 1 });
    expect(ben).toMatchObject({ green: 0, yellow: 1, red: 1, timeout: 1, total: 3 });

    // Trend14d is anchored to endDate (2026-10-31 23:59:59.999):
    // Ben has c-end (Oct 31) and t-mid (Oct 20) in last 14d -> curr = 2; c-mid (Oct 15) in prev 14d -> prev = 1.
    expect(ben.trend14d).toEqual({ prev: 1, curr: 2, delta: 1 });
  });

  it('returns zero totals cleanly when no records fall in the selected date range', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_cards = [
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date(2026, 9, 10, 9, 0, 0), revokedAt: null },
    ];

    const response = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=2026-12-24&endDate=2026-12-31',
    });
    const data = response.json();

    expect(response.statusCode).toBe(200);
    expect(data.meta.dateRange).toEqual({ startDate: '2026-12-24', endDate: '2026-12-31' });
    expect(data.cardsSummary.totals.total).toBe(0);
    expect(data.cardsSummary.incidentsByDayPeriod.flat().every((n: number) => n === 0)).toBe(true);
    expect(data.pupilCardStats[0].total).toBe(0);
  });

  it('supports one-sided date bounds (startDate only or endDate only)', async () => {
    database.rowsByTable.school_classes = [{ id: 10, name: '3a', grade: 3 }];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
    ];
    database.rowsByTable.behavior_cards = [
      { id: 'c1', pupilId: 101, classId: 10, cardType: 'green', createdAt: new Date(2026, 9, 5, 9, 0, 0), revokedAt: null },
      { id: 'c2', pupilId: 101, classId: 10, cardType: 'yellow', createdAt: new Date(2026, 9, 25, 9, 0, 0), revokedAt: null },
    ];

    const startOnly = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=2026-10-15',
    });
    expect(startOnly.statusCode).toBe(200);
    expect(startOnly.json().meta.dateRange).toEqual({ startDate: '2026-10-15', endDate: null });
    expect(startOnly.json().cardsSummary.totals).toMatchObject({ green: 0, yellow: 1, total: 1 });

    const endOnly = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?endDate=2026-10-15',
    });
    expect(endOnly.statusCode).toBe(200);
    expect(endOnly.json().meta.dateRange).toEqual({ startDate: null, endDate: '2026-10-15' });
    expect(endOnly.json().cardsSummary.totals).toMatchObject({ green: 1, yellow: 0, total: 1 });
  });

  it('rejects invalid date strings or inverted ranges with HTTP 400 and a German message', async () => {
    const inverted = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=2026-11-10&endDate=2026-11-01',
    });
    expect(inverted.statusCode).toBe(400);
    expect(inverted.json().error).toMatch(/Startdatum.*Enddatum/i);

    const badFormat = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?startDate=10.11.2026',
    });
    expect(badFormat.statusCode).toBe(400);
    expect(badFormat.json().error).toMatch(/Ungültiges Startdatum/i);

    const badCalendar = await app!.inject({
      method: 'GET',
      url: '/api/statistics/overview?endDate=2026-02-30',
    });
    expect(badCalendar.statusCode).toBe(400);
    expect(badCalendar.json().error).toMatch(/Ungültiges Enddatum/i);
  });

  it.each(['false', '0'])(
    'skips evaluation tables and returns lightweight pupils with confirmed ranks when includeEvaluations=%s',
    async (flagValue) => {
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
      ];
      database.rowsByTable.final_ranks = [
        {
          pupilId: 101,
          roundId: 'round-1',
          rank: 'Meister',
          overrideReason: 'Konferenzbeschluss',
        },
      ];
      database.rowsByTable.teaching_assignments = [
        { classId: 10, subjectCode: 'D', subjectName: 'Deutsch' },
      ];
      database.rowsByTable.teachers = [
        { id: 1, shortName: 'MUS', fullName: 'Max Muster (MUS)', active: true },
      ];
      database.rowsByTable.evaluations = [
        { id: 'ev-1', pupilId: 101, classId: 10, roundId: 'round-1', subjectCode: 'D', teacherId: 1 },
      ];
      database.rowsByTable.evaluation_items = [
        {
          id: 'it-1',
          evaluationId: 'ev-1',
          criterionId: 'crit-1',
          itemKey: 'org_1',
          rating: '+',
          version: 1,
          updatedByTeacherId: 1,
          updatedAt: new Date('2026-11-02T08:00:00Z'),
        },
      ];

      const forbiddenTables = new Set([
        'teaching_assignments',
        'teachers',
        'evaluations',
        'evaluation_items',
      ]);
      database.onQuery = (record) => {
        if (forbiddenTables.has(record.table)) {
          throw new Error(`Unexpected query to ${record.table} when includeEvaluations=${flagValue}`);
        }
      };

      const response = await app!.inject({
        method: 'GET',
        url: `/api/statistics/overview?includeEvaluations=${flagValue}`,
      });

      expect(response.statusCode).toBe(200);
      const data = response.json();

      const queriedTables = new Set(database.queries.map((q) => q.table));
      for (const table of forbiddenTables) {
        expect(queriedTables.has(table)).toBe(false);
      }
      expect(queriedTables.has('pupil_behavior_actions')).toBe(true);
      expect(queriedTables.has('final_ranks')).toBe(true);

      expect(data.classes).toEqual([{ id: 10, name: '3a', grade: 3 }]);
      expect(data.round).toMatchObject({ id: 'round-1', isLocked: false });
      expect(data.distribution).toEqual({
        lehrling: 0,
        geselle: 0,
        meister: 0,
        total: 0,
        percentLehrling: 0,
        percentGeselle: 0,
        percentMeister: 0,
      });
      expect(data.cardsSummary.totals).toMatchObject({ green: 1, total: 1 });
      expect(data.tagBreakdown).toEqual([]);
      expect(data.classBreakdown).toHaveLength(1);
      expect(data.classBreakdown[0]).toMatchObject({
        classId: 10,
        className: '3a',
        meister: 1,
        green: 1,
      });
      expect(data.gradeProgression).toHaveLength(4);
      expect(data.gradeProgression.find((g: { grade: number }) => g.grade === 3)).toMatchObject({
        grade: 3,
        meister: 1,
      });
      expect(data.pupilCardStats).toHaveLength(2);
      expect(data.scope).toEqual({ restricted: false, schoolWide: true, classIds: null });
      expect(data.meta).toEqual({ lastUntisSyncAt: null, dateRange: null });

      expect(data.pupils).toEqual([
        {
          id: 101,
          fullName: 'Anna Muster',
          classId: 10,
          className: '3a',
          grade: 3,
          conferenceDecision: {
            rank: 'Meister',
            isConfirmed: true,
            overrideReason: 'Konferenzbeschluss',
          },
          isConfirmed: true,
          overrideReason: 'Konferenzbeschluss',
        },
        {
          id: 102,
          fullName: 'Ben Problem',
          classId: 10,
          className: '3a',
          grade: 3,
          conferenceDecision: null,
          isConfirmed: false,
          overrideReason: null,
        },
      ]);
      expect(data.pupils[0].subjectResults).toBeUndefined();
      expect(data.pupils[0].teacherVotes).toBeUndefined();
    },
  );
});

describe('date range SQL bounds', () => {
  it('emits local wall-clock bounds, not UTC instants', async () => {
    // A `Date` is serialized by Drizzle with `toISOString()`; PostgreSQL drops the offset
    // when casting it to the `timestamp` (without time zone) columns, which shifted the
    // whole window by the server's UTC offset - one hour in Europe/Vienna, dropping the
    // last hour of the end day and adding two hours of the previous day.
    const { parseLocalDateBound } = await import('../routes/statistics.js');

    expect(parseLocalDateBound('2026-12-09', 'start')?.sql).toBe('2026-12-09 00:00:00.000');
    expect(parseLocalDateBound('2026-12-09', 'end')?.sql).toBe('2026-12-09 23:59:59.999');

    // A calendar day, not an instant: DST transitions must not move the boundary.
    expect(parseLocalDateBound('2026-03-29', 'end')?.sql).toBe('2026-03-29 23:59:59.999');
    expect(parseLocalDateBound('2026-10-25', 'start')?.sql).toBe('2026-10-25 00:00:00.000');

    // The local instant stays available for filtering already loaded rows in process.
    const end = parseLocalDateBound('2026-12-09', 'end');
    expect(end?.date.getHours()).toBe(23);
    expect(end?.date.getMinutes()).toBe(59);
    expect(end?.date.getSeconds()).toBe(59);

    // Calendar validation is unchanged.
    expect(parseLocalDateBound('2026-02-30', 'start')).toBeNull();
    expect(parseLocalDateBound('09.12.2026', 'start')).toBeNull();
  });
});

describe('GET /api/statistics/incidents drill-down endpoint', () => {
  it('rejects pupil tokens with HTTP 403', async () => {
    const Fastify = (await import('fastify')).default;
    const { statisticsRoutes } = await import('./statistics.js');
    const pupilApp = Fastify({ logger: false });
    pupilApp.decorate('authenticate', async (request) => {
      request.authUser = {
        id: 'pupil-user-1',
        username: 'pupil1',
        role: 'pupil',
        pupilId: 101,
      };
    });
    await pupilApp.register(statisticsRoutes, { prefix: '/api/statistics' });
    await pupilApp.ready();

    try {
      const response = await pupilApp.inject({
        method: 'GET',
        url: '/api/statistics/incidents',
      });
      expect(response.statusCode).toBe(403);
    } finally {
      await pupilApp.close();
    }
  });

  it('enforces class scope when STATISTICS_SCHOOL_WIDE=false', async () => {
    const { config } = await import('../config.js');
    const prevSchoolWide = config.statisticsSchoolWide;
    (config as { statisticsSchoolWide: boolean }).statisticsSchoolWide = false;

    try {
      database.rowsByTable.school_classes = [
        { id: 10, name: '3a', grade: 3, headTeacher1: null, headTeacher2: null },
        { id: 20, name: '3b', grade: 3, headTeacher1: null, headTeacher2: null },
      ];
      database.rowsByTable.teaching_assignments = [{ teacherId: 1, classId: 10 }];
      database.rowsByTable.teachers = [{ id: 1, shortName: 'MK', fullName: 'Max Lehrer' }];
      database.rowsByTable.pupils = [
        { id: 101, fullName: 'Anna Muster', classId: 10, className: '3a', grade: 3 },
        { id: 201, fullName: 'Lukas Fremd', classId: 20, className: '3b', grade: 3 },
      ];
      database.rowsByTable.behavior_cards = [
        {
          id: 'c1',
          pupilId: 101,
          classId: 10,
          teacherId: 1,
          cardType: 'yellow',
          tagId: null,
          note: 'In meiner Klasse',
          createdAt: new Date(2026, 10, 3, 10, 50, 0), // Tue, 4. Stunde
          revokedAt: null,
        },
        {
          id: 'c2',
          pupilId: 201,
          classId: 20,
          teacherId: 1,
          cardType: 'red',
          tagId: null,
          note: 'Fremde Klasse',
          createdAt: new Date(2026, 10, 3, 10, 55, 0),
          revokedAt: null,
        },
      ];

      // Unassigned classId is denied with 403
      const forbidden = await app!.inject({
        method: 'GET',
        url: '/api/statistics/incidents?classId=20',
      });
      expect(forbidden.statusCode).toBe(403);

      // School-wide query only returns incidents from allowed class 10
      const allowed = await app!.inject({
        method: 'GET',
        url: '/api/statistics/incidents',
      });
      expect(allowed.statusCode).toBe(200);
      const body = allowed.json();
      expect(body.total).toBe(1);
      expect(body.items).toHaveLength(1);
      expect(body.items[0].classId).toBe(10);
      expect(body.items[0].pupilName).toBe('Anna Muster');
    } finally {
      (config as { statisticsSchoolWide: boolean }).statisticsSchoolWide = prevSchoolWide;
    }
  });

  it('filters accurately by weekday, period, tagId, cardType, date range, and keyword with capped pagination', async () => {
    database.rowsByTable.school_classes = [
      { id: 10, name: '3a', grade: 3 },
      { id: 20, name: '3b', grade: 3 },
    ];
    database.rowsByTable.teachers = [
      { id: 1, shortName: 'MK', fullName: 'Max Lehrer' },
      { id: 2, shortName: 'SL', fullName: 'Sara Leitung' },
    ];
    database.rowsByTable.behavior_tags = [
      { id: 'tag-stoerung', label: 'Unterrichtsstörung' },
      { id: 'tag-lob', label: 'Hilfsbereitschaft' },
    ];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Lukas Berger', classId: 20, className: '3b', grade: 3 },
      { id: 102, fullName: 'Mia Gruber', classId: 20, className: '3b', grade: 3 },
    ];
    // 2026-11-03 is a Tuesday (weekday = 2); 2026-11-04 is a Wednesday (weekday = 3)
    // Period 4 is 10:40 - 11:30; Period 2 is 08:40 - 09:30
    database.rowsByTable.behavior_cards = [
      {
        id: 'c-tue-p4-yellow',
        pupilId: 101,
        classId: 20,
        teacherId: 1,
        cardType: 'yellow',
        tagId: 'tag-stoerung',
        note: 'Zwischenrufen in Mathematik',
        createdAt: new Date(2026, 10, 3, 11, 15, 0),
        revokedAt: null,
      },
      {
        id: 'c-tue-p4-green',
        pupilId: 102,
        classId: 20,
        teacherId: 2,
        cardType: 'green',
        tagId: 'tag-lob',
        note: 'Hat geholfen',
        createdAt: new Date(2026, 10, 3, 11, 20, 0),
        revokedAt: null,
      },
      {
        id: 'c-wed-p2-red',
        pupilId: 102,
        classId: 20,
        teacherId: 2,
        cardType: 'red',
        tagId: 'tag-stoerung',
        note: 'Arbeitsverweigerung',
        createdAt: new Date(2026, 10, 4, 9, 0, 0),
        revokedAt: null,
      },
    ];
    database.rowsByTable.timeout_incidents = [
      {
        id: 't-tue-p4',
        pupilId: 101,
        classId: 20,
        sentByTeacherId: 1,
        kind: 'timeout',
        tagId: 'tag-stoerung',
        taskAssignment: 'Aufgabenblatt S. 12',
        sentAt: new Date(2026, 10, 3, 11, 25, 0),
        status: 'resolved',
      },
    ];

    // Heatmap cell: Tuesday (2), 4. Stunde (4) -> matches yellow card + timeout (excludes green by default)
    const slotRes = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?weekday=2&period=4',
    });
    expect(slotRes.statusCode).toBe(200);
    const slotData = slotRes.json();
    expect(slotData.total).toBe(2);
    expect(slotData.items.map((i: any) => i.id)).toEqual(['t-tue-p4', 'c-tue-p4-yellow']);
    expect(slotData.items[0]).toMatchObject({
      source: 'timeout',
      type: 'timeout',
      pupilName: 'Lukas Berger',
      className: '3b',
      teacherShort: 'MK',
      tagLabel: 'Unterrichtsstörung',
      weekday: 2,
      period: 4,
    });

    // Tag filter returns green cards too when cardType is omitted
    const tagRes = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?tagId=tag-lob',
    });
    expect(tagRes.statusCode).toBe(200);
    expect(tagRes.json().total).toBe(1);
    expect(tagRes.json().items[0].id).toBe('c-tue-p4-green');

    // Keyword filter + pagination + max limit cap (999 -> capped at 200)
    const searchRes = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?q=Mathematik&limit=999',
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().limit).toBe(200);
    expect(searchRes.json().total).toBe(1);
    expect(searchRes.json().items[0].id).toBe('c-tue-p4-yellow');

    // Pagination offset/limit
    const page1 = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?tagId=tag-stoerung&limit=1&offset=0',
    });
    expect(page1.statusCode).toBe(200);
    expect(page1.json().total).toBe(3);
    expect(page1.json().items).toHaveLength(1);
    expect(page1.json().hasMore).toBe(true);

    // Invalid weekday -> 400
    const badDay = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?weekday=7',
    });
    expect(badDay.statusCode).toBe(400);
  });

  it('returns stage_action records when tagId matches a stage_action tag or cardType includes stage_action', async () => {
    database.rowsByTable.school_classes = [
      { id: 10, name: '3a', grade: 3 },
      { id: 20, name: '4b', grade: 4 },
    ];
    database.rowsByTable.teachers = [
      { id: 1, shortName: 'MÜL', fullName: 'Maria Müller' },
      { id: 2, shortName: 'HOF', fullName: 'Hans Hofer' },
    ];
    database.rowsByTable.behavior_tags = [
      { id: 'tag-eltern', label: 'Elterngespräch', targetType: 'stage_action' },
      { id: 'tag-stoerung', label: 'Unterrichtsstörung', targetType: 'yellow' },
    ];
    database.rowsByTable.pupils = [
      { id: 101, fullName: 'Lukas Gruber', classId: 10, className: '3a', grade: 3 },
      { id: 201, fullName: 'Tobias Leitner', classId: 20, className: '4b', grade: 4 },
    ];
    database.rowsByTable.pupil_behavior_actions = [
      {
        id: 'act-1',
        pupilId: 101,
        teacherId: 1,
        stageLevel: -5,
        stageTitle: 'Mahnstufe 1',
        status: 'completed',
        actionDate: new Date(2026, 11, 11, 10, 15, 0),
        tagId: 'tag-eltern',
        notes: 'Gespräch mit Eltern zur Lernvereinbarung',
      },
      {
        id: 'act-2',
        pupilId: 201,
        teacherId: 2,
        stageLevel: -6,
        stageTitle: 'Mahnstufe 2',
        status: 'pending',
        actionDate: new Date(2026, 11, 10, 14, 30, 0),
        tagId: 'tag-eltern',
        notes: 'Einladung zum Reflexionsgespräch',
      },
      {
        id: 'act-outside',
        pupilId: 101,
        teacherId: 1,
        stageLevel: -4,
        stageTitle: 'Alt',
        status: 'completed',
        actionDate: new Date(2026, 9, 5, 9, 0, 0),
        tagId: 'tag-eltern',
        notes: 'Außerhalb Zeitraum',
      },
    ];

    // Clicking a stage_action tag in TagBreakdownPanel sends tagId + date range
    const byTagRes = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?tagId=tag-eltern&startDate=2026-12-07&endDate=2026-12-13',
    });
    expect(byTagRes.statusCode).toBe(200);
    const byTag = byTagRes.json();
    expect(byTag.total).toBe(2);
    expect(byTag.items[0]).toMatchObject({
      id: 'act-1',
      source: 'action',
      type: 'stage_action',
      pupilId: 101,
      pupilName: 'Lukas Gruber',
      classId: 10,
      className: '3a',
      teacherShort: 'MÜL',
      tagId: 'tag-eltern',
      tagLabel: 'Elterngespräch',
      stageTitle: 'Mahnstufe 1',
      status: 'completed',
      note: 'Gespräch mit Eltern zur Lernvereinbarung',
    });
    expect(byTag.items[1]).toMatchObject({
      id: 'act-2',
      source: 'action',
      type: 'stage_action',
      pupilName: 'Tobias Leitner',
      stageTitle: 'Mahnstufe 2',
      status: 'pending',
    });

    // Filtering by cardType=stage_action + classId=10 + keyword search
    const byTypeRes = await app!.inject({
      method: 'GET',
      url: '/api/statistics/incidents?cardType=stage_action&classId=10&q=Lernvereinbarung',
    });
    expect(byTypeRes.statusCode).toBe(200);
    const byType = byTypeRes.json();
    expect(byType.total).toBe(1);
    expect(byType.items[0].id).toBe('act-1');
  });
});
