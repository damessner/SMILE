import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const LW_CLASS_ID = 999;

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

const {
  dbSelectMock,
  dbUpdateCalls,
  dbUpdateReturningMock,
  dbInsertValuesMock,
  getClassAccessMock,
  findPupilMock,
  validateBehaviorTagMock,
  broadcastMock,
  queueNotificationMock,
  queueWebUntisMock,
} = vi.hoisted(() => ({
  dbSelectMock: vi.fn<() => any[]>(() => []),
  dbUpdateCalls: [] as Array<{ table: unknown; set: Record<string, unknown> }>,
  dbUpdateReturningMock: vi.fn<() => any[]>(() => []),
  dbInsertValuesMock: vi.fn((_row?: unknown) => undefined),
  getClassAccessMock: vi.fn(async () => ({
    exists: true,
    isKv: false,
    isHeadmaster: false,
    isAdmin: false,
    canRecord: true,
  })),
  findPupilMock: vi.fn(async (pupilId: number) => ({ id: pupilId, fullName: 'Lukas Gruber' })),
  validateBehaviorTagMock: vi.fn(),
  broadcastMock: vi.fn(async (_classId: number, _message: unknown) => undefined),
  queueNotificationMock: vi.fn(),
  queueWebUntisMock: vi.fn(),
}));

function makeChain(result: any) {
  const p: any = Promise.resolve(result);
  p.from = () => p;
  p.where = () => p;
  p.limit = () => p;
  p.orderBy = () => p;
  p.returning = () => p;
  return p;
}

const dbMock: any = {
  select: vi.fn(() => makeChain(dbSelectMock())),
  update: vi.fn((table: unknown) => ({
    set: vi.fn((setValues: Record<string, unknown>) => {
      dbUpdateCalls.push({ table, set: setValues });
      return makeChain(dbUpdateReturningMock());
    }),
  })),
  insert: vi.fn(() => ({
    values: vi.fn((row: unknown) => {
      dbInsertValuesMock(row);
      return makeChain([row]);
    }),
  })),
};
dbMock.transaction = vi.fn(async (callback: (tx: unknown) => unknown) => callback(dbMock));

vi.mock('../db/index.js', () => ({
  getPool: vi.fn(() => ({
    query: vi.fn(async () => ({
      rows: [{ pupil_name: 'Lukas Gruber', class_name: '3a', actor_short: 'MBE' }],
    })),
  })),
  db: dbMock,
}));

vi.mock('../lib/guards.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/guards.js')>();
  return {
    ...actual,
    getClassAccess: getClassAccessMock,
    findPupilInClass: findPupilMock,
  };
});

vi.mock('../lib/behavior-tags.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/behavior-tags.js')>();
  return {
    ...actual,
    validateBehaviorTag: validateBehaviorTagMock,
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: broadcastMock,
}));

vi.mock('../lib/notification-events.js', () => ({
  queueClassEventNotification: queueNotificationMock,
  queueTimeoutEscalationNotification: vi.fn(),
  queueTimeoutEscalationUpdateNotification: vi.fn(),
}));

vi.mock('../lib/webuntis/sync.js', () => ({
  queueWebUntisClassregEvent: queueWebUntisMock,
  reconcileWebUntisClassregDeletion: vi.fn(),
}));

let app: FastifyInstance | null = null;
let currentUser: {
  id: string;
  username: string;
  role: 'admin' | 'head_teacher' | 'teacher' | 'pupil';
  teacherId?: number;
  viewAs?: boolean;
} = {
  id: 'u1',
  username: 'mberger',
  role: 'teacher',
  teacherId: 42,
};

const INCIDENT_ID = '0a4a88cd-2379-4ae4-a482-dd4b14d94bfb';
const RED_CARD_ID = '1b5b99de-3480-4bf5-b593-ee5c25e05c0c';
const TAG_ID = '2c6c00ef-4591-4ca6-c604-ff6d36f16d1d';

const activeIncident = {
  id: INCIDENT_ID,
  pupilId: 6120,
  classId: 430,
  sentByTeacherId: 42,
  sentAt: new Date('2026-11-30T08:10:00Z'),
  recordedAt: new Date('2026-11-30T08:10:00Z'),
  arrivedAt: new Date('2026-11-30T08:14:00Z'),
  checkedInBy: 99,
  retroactive: false,
  taskAssignment: 'Buch S. 42 Nr. 1-4',
  tagId: null as string | null,
  kind: 'timeout' as const,
  status: 'active' as const,
  redCardId: null as string | null,
  resolvedAt: null as Date | null,
  resolvedBy: null as number | null,
  resolutionNote: null as string | null,
  expiresAt: new Date('2026-11-30T08:55:00Z'),
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { timeoutRoutes } = await import('./timeouts.js');
  const Fastify = (await import('fastify')).default;
  app = Fastify();
  app.decorate('authenticate', async (request: any) => {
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
  dbUpdateCalls.length = 0;
  currentUser = { id: 'u1', username: 'mberger', role: 'teacher', teacherId: 42 };
  dbSelectMock.mockReturnValue([activeIncident]);
  dbUpdateReturningMock.mockReturnValue([
    { ...activeIncident, taskAssignment: 'Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen' },
  ]);
  getClassAccessMock.mockResolvedValue({
    exists: true,
    isKv: false,
    isHeadmaster: false,
    isAdmin: false,
    canRecord: true,
  });
  findPupilMock.mockResolvedValue({ id: 6120, fullName: 'Lukas Gruber' });
  validateBehaviorTagMock.mockResolvedValue({
    ok: true,
    tag: {
      id: TAG_ID,
      targetType: 'timeout',
      label: 'Unterrichtsstörung',
      isActive: true,
      sortOrder: 1,
    },
  });
});

const patch = (id: string, body: Record<string, unknown>) =>
  app!.inject({ method: 'PATCH', url: `/api/timeouts/${id}`, payload: body });

describe('PATCH /api/timeouts/:id — in-place Time-Out editing', () => {
  it('rejects a malformed UUID with 400', async () => {
    const res = await patch('not-a-uuid', { taskAssignment: 'Test' });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 when the incident does not exist', async () => {
    dbSelectMock.mockReturnValue([]);
    const res = await patch(INCIDENT_ID, { taskAssignment: 'Test' });
    expect(res.statusCode).toBe(404);
  });

  it('returns 403 for an unauthorized teacher and leaves the row unchanged', async () => {
    currentUser = { id: 'u2', username: 'other', role: 'teacher', teacherId: 7 };
    const res = await patch(INCIDENT_ID, { taskAssignment: 'Geändert' });
    expect(res.statusCode).toBe(403);
    expect(dbMock.update).not.toHaveBeenCalled();
    expect(broadcastMock).not.toHaveBeenCalled();
  });

  it('returns 403 in viewAs mode', async () => {
    currentUser = { id: 'u1', username: 'mberger', role: 'teacher', teacherId: 42, viewAs: true };
    const res = await patch(INCIDENT_ID, { taskAssignment: 'Geändert' });
    expect(res.statusCode).toBe(403);
    expect(dbMock.update).not.toHaveBeenCalled();
  });

  it('returns 400 when submitting a blank assignment with no tag on a non-cooldown Time-Out', async () => {
    const res = await patch(INCIDENT_ID, { taskAssignment: '   ', tagId: null });
    expect(res.statusCode).toBe(400);
    expect(dbMock.update).not.toHaveBeenCalled();
  });

  it('returns 400 when attempting to edit resolutionNote on an active Time-Out', async () => {
    const res = await patch(INCIDENT_ID, { resolutionNote: 'Zu früh' });
    expect(res.statusCode).toBe(400);
    expect(dbMock.update).not.toHaveBeenCalled();
  });

  it('lets the issuer edit taskAssignment and tagId, preserves arrivedAt/checkedInBy, logs audit, broadcasts TIMEOUT_UPDATED, and does not re-notify or sync WebUntis', async () => {
    const updatedRow = {
      ...activeIncident,
      taskAssignment: 'Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen',
      tagId: TAG_ID,
    };
    dbUpdateReturningMock.mockReturnValue([updatedRow]);

    const res = await patch(INCIDENT_ID, {
      taskAssignment: 'Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen',
      tagId: TAG_ID,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.incident.taskAssignment).toBe('Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen');
    expect(body.incident.tagId).toBe(TAG_ID);
    expect(body.incident.tagLabel).toBe('Unterrichtsstörung');
    expect(body.incident.arrivedAt).toBe(activeIncident.arrivedAt.toISOString());
    expect(body.incident.checkedInBy).toBe(99);

    // Ensure update only touches editable fields
    expect(dbUpdateCalls).toHaveLength(1);
    expect(dbUpdateCalls[0]!.set).toEqual({
      taskAssignment: 'Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen',
      tagId: TAG_ID,
    });

    // Audit log
    const auditRow: any = dbInsertValuesMock.mock.calls
      .map((c) => c[0])
      .find((r: any) => r?.action === 'TIMEOUT_UPDATED');
    expect(auditRow).toBeTruthy();
    expect(auditRow.entity).toBe('timeout_incident');
    expect(auditRow.entityId).toBe(INCIDENT_ID);
    expect(auditRow.payload.previousTaskAssignment).toBe('Buch S. 42 Nr. 1-4');
    expect(auditRow.payload.taskAssignment).toBe('Buch S. 42 Nr. 1-4, Arbeitsblatt Bruchrechnen');
    expect(auditRow.payload.previousTagId).toBeNull();
    expect(auditRow.payload.tagId).toBe(TAG_ID);
    expect(auditRow.payload.updatedByIssuer).toBe(true);

    // Broadcast to both class room and LW_CLASS_ID
    expect(broadcastMock).toHaveBeenCalledWith(
      430,
      expect.objectContaining({ type: 'TIMEOUT_UPDATED', classId: 430 }),
    );
    expect(broadcastMock).toHaveBeenCalledWith(
      LW_CLASS_ID,
      expect.objectContaining({ type: 'TIMEOUT_UPDATED', classId: 430 }),
    );

    // Zero duplicate notifications or WebUntis entries
    expect(queueNotificationMock).not.toHaveBeenCalled();
    expect(queueWebUntisMock).not.toHaveBeenCalled();
  });

  it('allows homeroom head (KV) and school leadership to edit and updates linked behavior_cards row when redCardId exists', async () => {
    currentUser = { id: 'u-kv', username: 'kv', role: 'teacher', teacherId: 77 };
    getClassAccessMock.mockResolvedValue({
      exists: true,
      isKv: true,
      isHeadmaster: false,
      isAdmin: false,
      canRecord: true,
    });
    const linkedIncident = { ...activeIncident, redCardId: RED_CARD_ID };
    dbSelectMock.mockReturnValue([linkedIncident]);
    dbUpdateReturningMock.mockReturnValue([
      { ...linkedIncident, taskAssignment: 'Arbeitsblatt fertigstellen', tagId: TAG_ID },
    ]);

    const res = await patch(INCIDENT_ID, {
      taskAssignment: 'Arbeitsblatt fertigstellen',
      tagId: TAG_ID,
    });

    expect(res.statusCode).toBe(200);
    // 1st update: timeoutIncidents, 2nd update: linked behaviorCards
    expect(dbUpdateCalls).toHaveLength(2);
    expect(dbUpdateCalls[1]!.set).toEqual({
      note: 'Unterrichtsstörung: Arbeitsblatt fertigstellen',
      tagId: TAG_ID,
    });
  });

  it('allows editing resolutionNote on a resolved Time-Out', async () => {
    currentUser = { id: 'u-head', username: 'sl', role: 'head_teacher', teacherId: 5 };
    getClassAccessMock.mockResolvedValue({
      exists: true,
      isKv: false,
      isHeadmaster: true,
      isAdmin: false,
      canRecord: true,
    });
    const resolvedIncident = {
      ...activeIncident,
      status: 'resolved' as const,
      resolvedAt: new Date('2026-11-30T08:40:00Z'),
      resolvedBy: 99,
      resolutionNote: 'Alte Rückmeldung',
    };
    dbSelectMock.mockReturnValue([resolvedIncident]);
    dbUpdateReturningMock.mockReturnValue([
      { ...resolvedIncident, resolutionNote: 'Arbeitsauftrag ruhig erledigt und besprochen' },
    ]);

    const res = await patch(INCIDENT_ID, {
      resolutionNote: 'Arbeitsauftrag ruhig erledigt und besprochen',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().incident.resolutionNote).toBe('Arbeitsauftrag ruhig erledigt und besprochen');
    expect(dbUpdateCalls).toHaveLength(1);
    expect(dbUpdateCalls[0]!.set.resolutionNote).toBe(
      'Arbeitsauftrag ruhig erledigt und besprochen',
    );
  });
});
