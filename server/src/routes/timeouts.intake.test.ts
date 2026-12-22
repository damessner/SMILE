import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  BEHAVIOUR_SCHOOL_WIDE: 'false',
};

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  insertRows: [] as Array<Record<string, unknown>>,
  onLwDuty: false,
  isSchoolLeader: false,
  canActOnTimeout: true,
  classAccess: { exists: true, canRecord: true },
  teacherById: new Map<number, { id: number; shortName: string; fullName: string; active: boolean }>([
    [42, { id: 42, shortName: 'LW1', fullName: 'LW Aufsicht', active: true }],
    [77, { id: 77, shortName: 'MUE', fullName: 'Max Müller', active: true }],
    [88, { id: 88, shortName: 'OLD', fullName: 'Alt Lehrer', active: false }],
  ]),
  broadcastToClass: vi.fn(),
  queueClassEventNotification: vi.fn(),
  queueWebUntisClassregEvent: vi.fn(),
  loadWebUntisSenderSyncConfig: vi.fn(async () => ({
    teacherUserId: 'u-77',
    autoSyncCards: false,
    teacherShort: 'MUE',
  })),
}));

function makeChain(result: unknown) {
  const p: Record<string, unknown> & Promise<unknown> = Promise.resolve(result) as never;
  const self = () => p;
  p.from = self;
  p.leftJoin = self;
  p.innerJoin = self;
  p.where = self;
  p.orderBy = self;
  p.limit = self;
  p.returning = self;
  p.onConflictDoUpdate = self;
  p.onConflictDoNothing = self;
  return p;
}

const dbMock = {
  select: vi.fn(() => makeChain(mocks.selectQueue.shift() ?? [])),
  insert: vi.fn(() => ({
    values: vi.fn((row: Record<string, unknown>) => {
      mocks.insertRows.push(row);
      const inserted = { id: mocks.insertRows.length, sentAt: row.sentAt ?? new Date(), ...row };
      return makeChain([inserted]);
    }),
  })),
  execute: vi.fn(async () => ({ rows: [] })),
  transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(dbMock)),
};

vi.mock('../db/index.js', () => ({
  getPool: () => ({ query: vi.fn(async () => ({ rows: [] })) }),
  db: dbMock,
}));

vi.mock('../lib/lw-duty.js', () => ({
  LW_CLASS_ID: 999,
  isLwDutyTeacher: vi.fn(async () => mocks.onLwDuty),
  canActOnTimeout: vi.fn(async () => mocks.canActOnTimeout),
  timeoutVisibility: vi.fn(async () => ({ onDuty: mocks.onLwDuty, classIds: [3] })),
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    isSchoolLeader: vi.fn(async () => mocks.isSchoolLeader),
    getClassAccess: vi.fn(async () => mocks.classAccess),
    findPupilInClass: vi.fn(async (pupilId: number, classId: number) => ({
      id: pupilId,
      classId,
      fullName: 'Lukas Berger',
      isArchived: false,
    })),
    getPupil: vi.fn(async (pupilId: number) => ({
      id: pupilId,
      classId: 3,
      fullName: 'Lukas Berger',
      isArchived: false,
    })),
    getTeacher: vi.fn(async (teacherId: number) => mocks.teacherById.get(teacherId)),
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: mocks.broadcastToClass,
}));

vi.mock('../lib/notification-events.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/notification-events.js')>();
  return {
    ...actual,
    queueClassEventNotification: mocks.queueClassEventNotification,
    queueTimeoutEscalationNotification: vi.fn(),
  };
});

vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: mocks.queueWebUntisClassregEvent,
  reconcileWebUntisClassregDeletion: vi.fn(),
}));

vi.mock('../lib/webuntis/actor-sync.js', () => ({
  loadWebUntisActorSyncConfig: vi.fn(async () => ({ autoSyncCards: false, teacherShort: 'LW1' })),
  loadWebUntisSenderSyncConfig: mocks.loadWebUntisSenderSyncConfig,
}));

let app: FastifyInstance | null = null;
let configModule: typeof import('../config.js') | null = null;
let currentUser: {
  id: string;
  username: string;
  role: 'admin' | 'teacher' | 'head_teacher' | 'pupil';
  teacherId?: number;
  viewAs?: boolean;
} = {
  id: 'u-lw',
  username: 'lw1',
  role: 'teacher',
  teacherId: 42,
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  configModule = await import('../config.js');
  const { timeoutRoutes } = await import('./timeouts.js');
  const Fastify = (await import('fastify')).default;
  app = Fastify();
  app.decorate('authenticate', async (request: { authUser?: typeof currentUser }) => {
    request.authUser = currentUser;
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
  if (configModule) {
    (configModule.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = false;
  }
  mocks.selectQueue.length = 0;
  mocks.insertRows.length = 0;
  mocks.onLwDuty = false;
  mocks.isSchoolLeader = false;
  mocks.canActOnTimeout = true;
  mocks.classAccess = { exists: true, canRecord: true };
  currentUser = {
    id: 'u-lw',
    username: 'lw1',
    role: 'teacher',
    teacherId: 42,
  };
});

describe('Lernwerkstatt intake & same-day duplicate checks', () => {
  it('GET /api/timeouts/intake-context refuses ordinary teachers not on LW duty', async () => {
    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/intake-context' });
    expect(res.statusCode).toBe(403);
  });

  it('GET /api/timeouts/intake-context returns pupils, teachers and day lessons for LW duty teachers', async () => {
    mocks.onLwDuty = true;
    mocks.selectQueue.push(
      [{ id: 101, fullName: 'Lukas Berger', classId: 3, className: '3a' }],
      [{ id: 77, shortName: 'MUE', fullName: 'Max Müller' }],
      [
        {
          classId: 3,
          period: 2,
          teacherId: 77,
          teacherShort: 'MUE',
          subjectCode: 'M',
          subjectName: 'Mathematik',
          room: '3A',
        },
      ],
    );

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/intake-context' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.canSelectSender).toBe(true);
    expect(body.pupils).toHaveLength(1);
    expect(body.teachers).toHaveLength(1);
    expect(body.dayLessons[0]).toMatchObject({ classId: 3, period: 2, teacherId: 77 });
  });

  it('GET /api/timeouts/intake-context marks canSelectSender=false in viewAs mode', async () => {
    mocks.isSchoolLeader = true;
    currentUser = { id: 'u-slc', username: 'slc', role: 'head_teacher', teacherId: 42, viewAs: true };
    mocks.selectQueue.push([], [], []);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/intake-context' });
    expect(res.statusCode).toBe(200);
    expect(res.json().canSelectSender).toBe(false);
  });

  it('GET /api/timeouts/day-incidents enforces access control and returns matching day incidents', async () => {
    mocks.canActOnTimeout = false;
    const denied = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/day-incidents?pupilId=101&date=2026-12-18',
    });
    expect(denied.statusCode).toBe(403);

    mocks.canActOnTimeout = true;
    mocks.selectQueue.push([
      {
        id: 'to-501',
        pupilId: 101,
        classId: 3,
        status: 'active',
        sentAt: new Date('2026-12-18T08:40:00Z'),
        retroactive: false,
        taskAssignment: 'Mathe S. 12',
        sentByTeacherId: 77,
        sentByTeacherShort: 'MUE',
        sentByTeacherName: 'Max Müller',
      },
    ]);

    const ok = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/day-incidents?pupilId=101&date=2026-12-18',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().incidents).toHaveLength(1);
    expect(ok.json().incidents[0]).toMatchObject({
      id: 'to-501',
      sentByTeacherShort: 'MUE',
      taskAssignment: 'Mathe S. 12',
    });
  });

  it('POST /api/timeouts lets LW duty supervisor attribute to sending teacher and check in immediately', async () => {
    mocks.onLwDuty = true;
    mocks.classAccess = { exists: true, canRecord: false };
    mocks.selectQueue.push([{ count: 2 }]);

    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Arbeitsblatt fertigstellen',
        sentByTeacherId: 77,
        arrived: true,
      },
    });

    expect(res.statusCode).toBe(201);
    const incidentInsert = mocks.insertRows[0]!;
    const auditInsert = mocks.insertRows[1]!;
    expect(incidentInsert.sentByTeacherId).toBe(77);
    expect(incidentInsert.checkedInBy).toBe(42);
    expect(incidentInsert.arrivedAt).toBeInstanceOf(Date);
    expect(auditInsert.actorId).toBe(42);
    expect(auditInsert.payload).toMatchObject({
      enteredByTeacherId: 42,
      sentByTeacherId: 77,
      arrivedImmediately: true,
    });
    expect(mocks.queueClassEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({ teacherId: 77 }),
    );
  });

  it('POST /api/timeouts forbids sender attribution override by regular class teachers and rejects inactive teachers', async () => {
    const denied = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Aufgabe',
        sentByTeacherId: 77,
      },
    });
    expect(denied.statusCode).toBe(403);

    mocks.onLwDuty = true;
    const inactive = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Aufgabe',
        sentByTeacherId: 88,
      },
    });
    expect(inactive.statusCode).toBe(400);
  });

  it('POST /api/timeouts rejects retroactive timeout with 409 TIMEOUT_SAME_DAY_EXISTS unless confirmDuplicateDay=true', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    // Ensure a school weekday (Mon-Fri)
    while (yesterday.getDay() === 0 || yesterday.getDay() === 6) {
      yesterday.setDate(yesterday.getDate() - 1);
    }
    const y = yesterday.getFullYear();
    const m = String(yesterday.getMonth() + 1).padStart(2, '0');
    const d = String(yesterday.getDate()).padStart(2, '0');
    const retroDate = `${y}-${m}-${d}`;

    // 1. exact slot duplicate check -> [], 2. same-day check -> existing row
    mocks.selectQueue.push([], [
      {
        id: 'to-300',
        pupilId: 101,
        classId: 3,
        status: 'resolved',
        sentAt: new Date(`${retroDate}T08:40:00`),
        retroactive: false,
        taskAssignment: 'Störung in Deutsch',
        sentByTeacherId: 77,
        sentByTeacherShort: 'MUE',
        sentByTeacherName: 'Max Müller',
      },
    ]);

    const conflictRes = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Nachtrag Mathe',
        retroactive: true,
        retroactiveDate: retroDate,
        retroactivePeriod: 3,
      },
    });

    expect(conflictRes.statusCode).toBe(409);
    const conflictBody = conflictRes.json();
    expect(conflictBody.code).toBe('TIMEOUT_SAME_DAY_EXISTS');
    expect(conflictBody.existingIncidents).toHaveLength(1);

    // Retry with explicit confirmation bypasses same-day warning
    mocks.selectQueue.push([], [{ count: 3 }]);
    const confirmedRes = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Nachtrag Mathe',
        retroactive: true,
        retroactiveDate: retroDate,
        retroactivePeriod: 3,
        confirmDuplicateDay: true,
      },
    });
    expect(confirmedRes.statusCode).toBe(201);
  });
});

describe('Default config (BEHAVIOUR_SCHOOL_WIDE=true) authorization boundaries', () => {
  beforeEach(() => {
    (configModule!.config as { behaviourSchoolWide: boolean }).behaviourSchoolWide = true;
    mocks.onLwDuty = false;
    mocks.isSchoolLeader = false;
    mocks.canActOnTimeout = false;
    mocks.classAccess = { exists: true, canRecord: false };
    currentUser = {
      id: 'u-teacher-42',
      username: 'teacher42',
      role: 'teacher',
      teacherId: 42,
    };
  });

  it('GET /api/timeouts/intake-context returns 403 for an ordinary teacher not on LW duty', async () => {
    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/intake-context' });
    expect(res.statusCode).toBe(403);
  });

  it('GET /api/timeouts/day-incidents returns 403 for an unassigned class', async () => {
    const res = await app!.inject({
      method: 'GET',
      url: '/api/timeouts/day-incidents?pupilId=101&date=2026-12-21',
    });
    expect(res.statusCode).toBe(403);
  });

  it('POST /api/timeouts returns 403 when an ordinary teacher overrides sentByTeacherId', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'security-audit-marker',
        sentByTeacherId: 77,
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.insertRows).toHaveLength(0);
    expect(mocks.loadWebUntisSenderSyncConfig).not.toHaveBeenCalled();
    expect(mocks.queueWebUntisClassregEvent).not.toHaveBeenCalled();
  });

  it('POST /api/timeouts still allows self-attributed cross-class timeout creation', async () => {
    mocks.selectQueue.push([{ count: 1 }]);
    const res = await app!.inject({
      method: 'POST',
      url: '/api/timeouts',
      payload: {
        pupilId: 101,
        classId: 3,
        kind: 'timeout',
        taskAssignment: 'Pausenaufsicht-Vorfall',
      },
    });
    expect(res.statusCode).toBe(201);
    const incidentInsert = mocks.insertRows[0]!;
    expect(incidentInsert.sentByTeacherId).toBe(42);
  });

  it('GET /api/timeouts/intake-context still returns canSelectSender=false in viewAs mode', async () => {
    mocks.isSchoolLeader = true;
    currentUser = {
      id: 'u-slc',
      username: 'slc',
      role: 'head_teacher',
      teacherId: 42,
      viewAs: true,
    };
    mocks.selectQueue.push([], [], []);

    const res = await app!.inject({ method: 'GET', url: '/api/timeouts/intake-context' });
    expect(res.statusCode).toBe(200);
    expect(res.json().canSelectSender).toBe(false);
  });
});
