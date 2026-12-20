import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../lib/guards.js';
import { getPersistedUserSessionState } from '../lib/session.js';
import { handleWebSocketConnection, resetLiveSyncForTests } from './live-sync.js';
import * as liveSyncModule from './live-sync.js';

vi.mock('drizzle-orm', () => ({
  and: vi.fn(),
  desc: vi.fn(),
  eq: vi.fn(),
  sql: vi.fn(),
}));

vi.mock('../db/schema.js', () => ({
  classRoundLocks: { roundId: {}, classId: {}, isLocked: {} },
  evaluationItems: { id: {}, evaluationId: {}, itemKey: {}, version: {} },
  evaluations: {},
  observationRounds: { createdAt: {} },
  teachingAssignments: {},
}));

const lockMock = vi.hoisted(() => ({
  locked: false,
  acquireCalls: 0,
  sharedAcquireCalls: 0,
  lockStateCalls: 0,
  lockStateWithCalls: 0,
  flipLockedDuringAcquire: false,
}));

vi.mock('../lib/class-round-lock.js', () => ({
  getClassRoundLockState: vi.fn(async () => {
    lockMock.lockStateCalls += 1;
    return lockMock.locked;
  }),
  acquireClassRoundLock: vi.fn(async () => {
    lockMock.acquireCalls += 1;
    if (lockMock.flipLockedDuringAcquire) {
      lockMock.locked = true;
    }
  }),
  acquireClassRoundSharedLock: vi.fn(async () => {
    lockMock.sharedAcquireCalls += 1;
    if (lockMock.flipLockedDuringAcquire) {
      lockMock.locked = true;
    }
  }),
  getClassRoundLockStateWith: vi.fn(async () => {
    lockMock.lockStateWithCalls += 1;
    return lockMock.locked;
  }),
  isClassRoundLocked: vi.fn((g: boolean, c: boolean) => Boolean(g || c)),
}));

/**
 * Rows the mocked reads return.
 *
 * The rating path reads `evaluations` and then `evaluation_items`; every other read in
 * these tests wants the open observation round, which stays the default.
 */
const dbState = vi.hoisted(() => ({
  evaluations: [] as any[],
  evaluationItems: [] as any[],
  /** Makes the empty-cell insert lose the unique-index race and seeds the winner. */
  itemInsertConflicts: false,
  /** Simulates an atomic UPDATE version mismatch (0 rows returned while row still exists). */
  itemUpdateVersionMismatch: false,
  /** Counts SQL statements executed via mocked db (select/insert/update). */
  statementCount: 0,
}));

vi.mock('../db/index.js', async () => {
  const schema = await import('../db/schema.js');
  const activeRound = { id: 'round-test', isLocked: false };
  const query: any = {
    __table: undefined as unknown,
    from: (table: unknown) => {
      query.__table = table;
      return query;
    },
    where: () => query,
    orderBy: () => query,
    limit: async () => {
      dbState.statementCount += 1;
      if (query.__table === schema.evaluations) return dbState.evaluations;
      if (query.__table === schema.evaluationItems) return dbState.evaluationItems;
      return [activeRound];
    },
  };
  const dbHandle: any = {
    select: () => {
      query.__table = undefined;
      return query;
    },
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        const execInsert = async () => {
          dbState.statementCount += 1;
          if (table === schema.evaluationItems && dbState.itemInsertConflicts) {
            dbState.evaluationItems = [
              {
                id: 'item-winner',
                evaluationId: 'eval-1',
                itemKey: 'org_1',
                rating: '+',
                version: 1,
                updatedByTeacherId: 7,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
              },
            ];
            return [];
          }
          return Array.isArray(values) ? values : [values];
        };
        return {
          onConflictDoNothing: () => ({
            returning: execInsert,
          }),
          returning: execInsert,
        };
      },
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            dbState.statementCount += 1;
            const current = dbState.evaluationItems[0];
            if (!current || dbState.itemUpdateVersionMismatch) return [];
            const next = { ...current, ...values, version: (current.version ?? 0) + 1 };
            dbState.evaluationItems[0] = next;
            return [next];
          },
        }),
      }),
    }),
  };
  dbHandle.transaction = async (cb: (tx: unknown) => Promise<unknown>) => cb(dbHandle);
  return {
    db: dbHandle,
    getPool: () => ({ query: vi.fn() }),
  };
});

vi.mock('../config.js', () => ({
  config: {
    wsRoomMaxClients: 20,
    wsSoftLockTtlMs: 1_000,
    wsRateLimit: { perSecond: 10, burst: 40 },
    submissionDeadline: new Date('2099-01-01T00:00:00.000Z'),
  },
}));

vi.mock('../lib/guards.js', () => ({
  getClassAccess: vi.fn(async () => ({
    classId: 101,
    exists: true,
    isAdmin: false,
    isHeadmaster: false,
    isKv: false,
    teaches: true,
    isCoreTeacher: true,
    subjects: [{ code: 'D', name: 'Deutsch', isCoreSmile: true }, { code: 'M', name: 'Mathematik', isCoreSmile: true }],
    canRead: true,
    canRecord: true,
    canRate: true,
    canManagePupils: false,
    canRunConference: false,
  })),
  findPupilInClass: vi.fn(async (pupilId: number) => ({ id: pupilId, classId: 101 })),
  canRatePupilSubject: vi.fn(async () => true),
  canRateSubject: vi.fn((access: any, code: string) => access.subjects.some((subject: any) => subject.code === code)),
  invalidateClassAccessCache: vi.fn(),
  invalidateGuardCaches: vi.fn(),
  MAX_POSTGRES_INTEGER: 2_147_483_647,
  parsePositiveInt: (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null,
  hasPersistedTeacherActor: (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
  safeTeacherId: (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null),
}));

vi.mock('../lib/session.js', () => ({
  getPersistedUserSessionState: vi.fn(async () => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
  })),
}));

vi.mock('../lib/rubric.js', () => ({
  isValidRating: vi.fn(),
  invalidateRubricCache: vi.fn(),
  loadRubricIndex: vi.fn(async () => ({})),
  resolveCriterionId: vi.fn(() => 'criterion-1'),
}));

class TestSocket {
  readyState = 1;
  closeCode: number | undefined;
  messages: Array<Record<string, unknown>> = [];
  private handlers = new Map<string, (...args: any[]) => unknown>();

  on(event: string, handler: (...args: any[]) => unknown): void {
    this.handlers.set(event, handler);
  }

  send(raw: string): void {
    this.messages.push(JSON.parse(raw));
  }

  close(code = 1000): void {
    this.closeCode = code;
    this.readyState = 3;
    void this.handlers.get('close')?.();
  }

  async receive(message: unknown): Promise<void> {
    await this.handlers.get('message')?.(Buffer.from(JSON.stringify(message)));
  }
}

const USER: AuthUser = {
  id: 'teacher-1',
  username: 'teacher',
  role: 'teacher',
  teacherId: 1,
  mustChangePassword: false,
};

async function subscribe(socket: TestSocket, classId = 101, user: AuthUser = USER): Promise<void> {
  handleWebSocketConnection(socket, user, 'Lehrkraft');
  await socket.receive({ type: 'SUBSCRIBE_CLASS', payload: { classId } });
}

afterEach(() => {
  resetLiveSyncForTests();
  dbState.evaluations = [];
  dbState.evaluationItems = [];
  dbState.itemInsertConflicts = false;
  dbState.itemUpdateVersionMismatch = false;
  dbState.statementCount = 0;
  lockMock.locked = false;
  lockMock.acquireCalls = 0;
  lockMock.sharedAcquireCalls = 0;
  lockMock.lockStateCalls = 0;
  lockMock.lockStateWithCalls = 0;
  lockMock.flipLockedDuringAcquire = false;
  vi.mocked(getPersistedUserSessionState).mockReset().mockResolvedValue({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
  });
  vi.useRealTimers();
});

describe('subject-scoped WebSocket cell locks', () => {
  it('expires each subject lock and broadcasts an unlock for the same subject only', async () => {
    vi.useFakeTimers();
    const deutschOwner = new TestSocket();
    const mathOwner = new TestSocket();
    const observer = new TestSocket();
    await subscribe(deutschOwner);
    await subscribe(mathOwner);
    await subscribe(observer);

    await deutschOwner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });
    await mathOwner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'M' },
    });
    expect(observer.messages.filter((message) => message.type === 'CELL_LOCKED')).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1_000);

    const unlocks = observer.messages.filter((message) => message.type === 'CELL_UNLOCKED');
    expect(unlocks).toHaveLength(2);
    expect(unlocks.map((message) => message.subjectCode).sort()).toEqual(['D', 'M']);
  });

  it('releases only that client’s locks when its connection closes', async () => {
    const owner = new TestSocket();
    const observer = new TestSocket();
    await subscribe(owner);
    await subscribe(observer);

    await owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });
    owner.close();

    await vi.waitFor(() => expect(observer.messages).toContainEqual({
        type: 'CELL_UNLOCKED',
        classId: 101,
        pupilId: 501,
        itemKey: 'org_1',
        subjectCode: 'D',
      }));
  });

  it('releases an owner’s locks when it unsubscribes from that class', async () => {
    const owner = new TestSocket();
    const observer = new TestSocket();
    await subscribe(owner);
    await subscribe(observer);

    await owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'M' },
    });
    await owner.receive({ type: 'UNSUBSCRIBE_CLASS', payload: { classId: 101 } });

    expect(observer.messages).toContainEqual({
      type: 'CELL_UNLOCKED',
      classId: 101,
      pupilId: 501,
      itemKey: 'org_1',
      subjectCode: 'M',
    });
  });

  it('does not let a class reader without a subject assignment publish a cell lock', async () => {
    const owner = new TestSocket();
    const observer = new TestSocket();
    await subscribe(owner);
    await subscribe(observer);

    await owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'E' },
    });

    expect(observer.messages.some((message) => message.type === 'CELL_LOCKED')).toBe(false);
  });

  it('refuses a rating from an administrator without a persisted teacher actor', async () => {
    const socket = new TestSocket();
    const admin: AuthUser = {
      id: 'admin-without-teacher',
      username: 'admin',
      role: 'admin',
      mustChangePassword: false,
      sessionVersion: 0,
    };
    await subscribe(socket, 101, admin);

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        itemKey: 'org_1',
        subjectCode: 'D',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'admin-rating-test',
      },
    });

    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Bewertungen sind nicht verfügbar, weil kein Lehrkraftkonto zur Erfassung zugeordnet ist.',
      code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
      clientMutationId: 'admin-rating-test',
    });
  });

  it('keeps identical cells in separate class rooms independent', async () => {
    vi.useFakeTimers();
    const class101Owner = new TestSocket();
    const class101Observer = new TestSocket();
    const class102Owner = new TestSocket();
    const class102Observer = new TestSocket();
    await subscribe(class101Owner, 101);
    await subscribe(class101Observer, 101);
    await subscribe(class102Owner, 102);
    await subscribe(class102Observer, 102);

    await class101Owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });
    await class102Owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 102, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(class101Observer.messages).toContainEqual(expect.objectContaining({
      type: 'CELL_UNLOCKED',
      classId: 101,
      subjectCode: 'D',
      pupilId: 501,
      itemKey: 'org_1',
    }));
    expect(class102Observer.messages).toContainEqual(expect.objectContaining({
      type: 'CELL_UNLOCKED',
      classId: 102,
      subjectCode: 'D',
      pupilId: 501,
      itemKey: 'org_1',
    }));
  });

  it('sends active subject locks to a client that subscribes after reconnecting', async () => {
    const owner = new TestSocket();
    const beforeDisconnect = new TestSocket();
    await subscribe(owner);
    await subscribe(beforeDisconnect);
    await owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'M' },
    });

    const reconnect = new TestSocket();
    await subscribe(reconnect);

    expect(reconnect.messages).toContainEqual(expect.objectContaining({
      type: 'CELL_LOCKED',
      classId: 101,
      subjectCode: 'M',
      pupilId: 501,
      itemKey: 'org_1',
    }));
  });

  it('rejects class subscription after the token session was revoked on another worker', async () => {
    vi.mocked(getPersistedUserSessionState).mockResolvedValueOnce({
      sessionVersion: 1,
      mustChangePassword: false,
      teacherActive: true,
    });
    const staleSocket = new TestSocket();
    await subscribe(staleSocket, 101, { ...USER, id: 'revoked-teacher', sessionVersion: 0 });

    expect(staleSocket.closeCode).toBe(1008);
    expect(staleSocket.messages.some((message) => message.type === 'SYNCED')).toBe(false);
  });

  it('does not broadcast class data to a socket revoked on another worker', async () => {
    const staleUser = { ...USER, id: 'revoked-teacher', sessionVersion: 0 };
    const staleSocket = new TestSocket();
    await subscribe(staleSocket, 101, staleUser);
    vi.mocked(getPersistedUserSessionState).mockImplementation(async (userId) => ({
      sessionVersion: userId === staleUser.id ? 1 : 0,
      mustChangePassword: false,
      teacherActive: true,
    }));

    await liveSyncModule.broadcastToClass(101, { type: 'RATING_UPDATED', pupilId: 501 });

    expect(staleSocket.closeCode).toBe(1008);
    expect(staleSocket.messages.some((message) => message.type === 'RATING_UPDATED')).toBe(false);
  });

  it('closes a reset user’s socket and releases its locks immediately', async () => {
    const owner = new TestSocket();
    const observer = new TestSocket();
    await subscribe(owner);
    await subscribe(observer, 101, { ...USER, id: 'observer-teacher' });
    await owner.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });

    const closeUserWebSockets = (liveSyncModule as any).closeUserWebSockets;
    expect(closeUserWebSockets).toBeTypeOf('function');
    closeUserWebSockets(USER.id);

    expect(owner.closeCode).toBe(1008);
    expect(owner.messages).toContainEqual(expect.objectContaining({
      type: 'ERROR',
      code: 'PASSWORD_CHANGE_REQUIRED',
    }));
    await vi.waitFor(() => expect(observer.messages).toContainEqual(expect.objectContaining({
      type: 'CELL_UNLOCKED',
      classId: 101,
      subjectCode: 'D',
      pupilId: 501,
    })));
  });

  it('answers an empty-cell insert race with a reconcilable CONFLICT, not an error', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const { findPupilInClass } = await import('../lib/guards.js');
    const rubric = await import('../lib/rubric.js');
    vi.mocked(findPupilInClass).mockResolvedValue({ id: 501, classId: 101 } as never);
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue(1 as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    dbState.evaluations = [{ id: 'eval-1', subjectCode: 'D' }];
    // Both clients read the cell as empty; the other client's insert won the race.
    dbState.evaluationItems = [];
    dbState.itemInsertConflicts = true;

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        itemKey: 'org_1',
        subjectCode: 'D',
        rating: 'A',
        expectedVersion: 0,
        clientMutationId: 'mut-race-1',
      },
    });

    // The client reconciles a CONFLICT that carries evaluationId + currentRating +
    // currentVersion; a bare ERROR would leave the losing teacher's screen stale with no
    // way to learn what actually landed.
    expect(socket.messages).toContainEqual(
      expect.objectContaining({
        type: 'CONFLICT',
        evaluationId: 'eval-1',
        pupilId: 501,
        itemKey: 'org_1',
        subjectCode: 'D',
        currentRating: '+',
        currentVersion: 1,
        clientMutationId: 'mut-race-1',
      }),
    );
    expect(socket.messages.some((message) => message.type === 'ERROR')).toBe(false);
  });

  it('rejects UPDATE_RATING with CLASS_CONFERENCE_LOCKED when the class conference is locked', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue(1 as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    lockMock.locked = true;

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'mut-lock-1',
      },
    });

    expect(lockMock.sharedAcquireCalls).toBe(1);
    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
      code: 'CLASS_CONFERENCE_LOCKED',
      clientMutationId: 'mut-lock-1',
    });
  });

  it('re-checks the conference lock inside the transaction after acquiring the advisory lock', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue(1 as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    // Initially unlocked when the pre-check runs; chair locks the class right before tx acquires lock.
    lockMock.locked = false;
    lockMock.flipLockedDuringAcquire = true;

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'mut-lock-race',
      },
    });

    expect(lockMock.sharedAcquireCalls).toBe(1);
    expect(lockMock.acquireCalls).toBe(0);
    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
      code: 'CLASS_CONFERENCE_LOCKED',
      clientMutationId: 'mut-lock-race',
    });
    expect(socket.messages.some((m) => m.type === 'RATING_ACK')).toBe(false);
  });

  it('rejects a raster write on a submitted evaluation without touching its items', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue(1 as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    dbState.evaluations = [{ id: 'eval-submitted', subjectCode: 'D', isSubmitted: true }];
    dbState.evaluationItems = [];

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'mut-submitted-1',
      },
    });

    // /status refuses rank changes on a submitted ballot until /reopen; the items behind
    // that ballot must follow the same rule or the conference evidence can be rewritten
    // silently after the vote was cast.
    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Diese Bewertung ist bereits eingereicht. Bitte zuerst wieder öffnen.',
      code: 'EVALUATION_SUBMITTED',
      clientMutationId: 'mut-submitted-1',
    });
    expect(dbState.evaluationItems).toEqual([]);
  });

  it('executes 0 DB statements on warm CELL_FOCUS and at most 4 statements on warm UPDATE_RATING', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue('criterion-1' as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    dbState.evaluations = [{ id: 'eval-1', subjectCode: 'D', isSubmitted: false }];
    dbState.evaluationItems = [
      {
        id: 'item-1',
        evaluationId: 'eval-1',
        itemKey: 'org_1',
        rating: '+',
        version: 1,
        updatedByTeacherId: 1,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ];

    // Warm CELL_FOCUS should execute 0 DB statements.
    dbState.statementCount = 0;
    lockMock.sharedAcquireCalls = 0;
    lockMock.lockStateCalls = 0;
    lockMock.lockStateWithCalls = 0;
    await socket.receive({
      type: 'CELL_FOCUS',
      payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
    });
    expect(dbState.statementCount + lockMock.sharedAcquireCalls + lockMock.lockStateCalls + lockMock.lockStateWithCalls).toBe(0);

    // Warm UPDATE_RATING (expectedVersion > 0) should execute at most 4 DB statements:
    // 1. acquireClassRoundSharedLock, 2. getClassRoundLockStateWith, 3. SELECT evaluations, 4. UPDATE evaluation_items.
    dbState.statementCount = 0;
    lockMock.sharedAcquireCalls = 0;
    lockMock.lockStateCalls = 0;
    lockMock.lockStateWithCalls = 0;
    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '++',
        expectedVersion: 1,
        clientMutationId: 'mut-warm-update',
      },
    });
    expect(socket.messages).toContainEqual({ type: 'RATING_ACK', clientMutationId: 'mut-warm-update' });
    expect(lockMock.lockStateCalls).toBe(0); // pre-tx lock check removed
    expect(dbState.statementCount + lockMock.sharedAcquireCalls + lockMock.lockStateWithCalls).toBeLessThanOrEqual(4);

    // Warm UPDATE_RATING (expectedVersion === 0) should also execute at most 4 DB statements.
    dbState.statementCount = 0;
    lockMock.sharedAcquireCalls = 0;
    lockMock.lockStateCalls = 0;
    lockMock.lockStateWithCalls = 0;
    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_2',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'mut-warm-insert',
      },
    });
    expect(socket.messages).toContainEqual({ type: 'RATING_ACK', clientMutationId: 'mut-warm-insert' });
    expect(lockMock.lockStateCalls).toBe(0);
    expect(dbState.statementCount + lockMock.sharedAcquireCalls + lockMock.lockStateWithCalls).toBeLessThanOrEqual(4);
  });

  it('returns conflict_missing when expectedVersion > 0 targets a deleted or non-existent item', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue('criterion-1' as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    dbState.evaluations = [{ id: 'eval-1', subjectCode: 'D', isSubmitted: false }];
    dbState.evaluationItems = [];

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 2,
        clientMutationId: 'mut-missing-1',
      },
    });

    expect(socket.messages).toContainEqual({
      type: 'CONFLICT',
      message: 'Konflikt: Die Bewertung wurde seit dem letzten Laden geändert.',
      evaluationId: 'eval-1',
      classId: 101,
      pupilId: 501,
      itemKey: 'org_1',
      subjectCode: 'D',
      currentRating: '',
      currentVersion: 0,
      updatedBy: '',
      clientMutationId: 'mut-missing-1',
    });
  });

  it('returns conflict_item with lostInsertRace=false when expectedVersion > 0 mismatches current version', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue('criterion-1' as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    const winnerAt = new Date('2026-01-02T10:00:00.000Z');
    dbState.evaluations = [{ id: 'eval-1', subjectCode: 'D', isSubmitted: false }];
    dbState.evaluationItems = [
      {
        id: 'item-1',
        evaluationId: 'eval-1',
        itemKey: 'org_1',
        rating: '++',
        version: 4,
        updatedByTeacherId: 2,
        updatedAt: winnerAt,
      },
    ];
    dbState.itemUpdateVersionMismatch = true;

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 3,
        clientMutationId: 'mut-stale-1',
      },
    });

    expect(socket.messages).toContainEqual({
      type: 'CONFLICT',
      message: 'Konflikt: Eine Kollegin oder ein Kollege hat diesen Wert gerade geändert.',
      evaluationId: 'eval-1',
      classId: 101,
      pupilId: 501,
      itemKey: 'org_1',
      subjectCode: 'D',
      currentRating: '++',
      currentVersion: 4,
      updatedAt: winnerAt.toISOString(),
      clientMutationId: 'mut-stale-1',
    });
  });

  it('enforces archived-pupil rules: rejects expectedVersion === 0 and allows expectedVersion > 0', async () => {
    const socket = new TestSocket();
    await subscribe(socket);

    const { findPupilInClass } = await import('../lib/guards.js');
    const rubric = await import('../lib/rubric.js');
    vi.mocked(rubric.loadRubricIndex).mockResolvedValue({ keyToCriterion: new Map() } as never);
    vi.mocked(rubric.resolveCriterionId).mockReturnValue('criterion-1' as never);
    vi.mocked(rubric.isValidRating).mockReturnValue(true);

    vi.mocked(findPupilInClass).mockImplementation(async (pupilId, classId, opts) =>
      opts?.allowArchived
        ? { id: pupilId, classId, fullName: 'Archived Pupil', isArchived: true }
        : undefined,
    );

    dbState.evaluations = [{ id: 'eval-arch', subjectCode: 'D', isSubmitted: false }];
    dbState.evaluationItems = [
      {
        id: 'item-arch',
        evaluationId: 'eval-arch',
        itemKey: 'org_1',
        rating: '+',
        version: 1,
        updatedByTeacherId: 1,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ];

    // expectedVersion === 0 must be rejected for an archived pupil
    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '++',
        expectedVersion: 0,
        clientMutationId: 'mut-arch-0',
      },
    });
    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Dieser Schüler gehört nicht zu dieser Klasse.',
      clientMutationId: 'mut-arch-0',
    });

    // expectedVersion > 0 must succeed for correcting an existing rating on an archived pupil
    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 101,
        pupilId: 501,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '++',
        expectedVersion: 1,
        clientMutationId: 'mut-arch-1',
      },
    });
    expect(socket.messages).toContainEqual({
      type: 'RATING_ACK',
      clientMutationId: 'mut-arch-1',
    });
  });
});
