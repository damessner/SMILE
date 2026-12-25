import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../lib/guards.js';
import { getPersistedUserSessionState } from '../lib/session.js';
import { endRestore, tryBeginRestore } from '../lib/restore-lock.js';

vi.mock('../lib/session.js', () => ({
  getPersistedUserSessionState: vi.fn(async () => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
  })),
}));

const dbHarness = vi.hoisted(() => ({
  select: null as (() => unknown) | null,
  transaction: null as ((cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>) | null,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  return {
    ...actual,
    db: new Proxy(actual.db as unknown as Record<string, unknown>, {
      get(target, prop, receiver) {
        if (prop === 'select' && dbHarness.select) return dbHarness.select;
        if (prop === 'transaction' && dbHarness.transaction) return dbHarness.transaction;
        return Reflect.get(target, prop, receiver);
      },
    }),
  };
});

class TestSocket {
  readyState = 1;
  handlers = new Map<string, (...args: any[]) => unknown>();
  messages: unknown[] = [];
  closeCode: number | undefined;
  closeReason: string | undefined;

  on(event: string, handler: (...args: any[]) => unknown): void {
    this.handlers.set(event, handler);
  }

  send(raw: string): void {
    this.messages.push(JSON.parse(raw));
  }

  close(code?: number, reason?: string): void {
    this.closeCode = code;
    this.closeReason = reason;
  }

  async receive(message: unknown): Promise<void> {
    const handler = this.handlers.get('message');
    if (!handler) throw new Error('message handler was not registered');
    await handler(Buffer.from(JSON.stringify(message)));
  }
}

const TEST_ENV: Record<string, string> = {
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-live-sync-tests',
};

let savedEnv: NodeJS.ProcessEnv;
let handleWebSocketConnection: typeof import('./live-sync.js').handleWebSocketConnection;
let resetLiveSyncForTests: typeof import('./live-sync.js').resetLiveSyncForTests;

beforeAll(async () => {
  savedEnv = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  const liveSync = await import('./live-sync.js');
  handleWebSocketConnection = liveSync.handleWebSocketConnection;
  resetLiveSyncForTests = liveSync.resetLiveSyncForTests;
});

afterAll(() => {
  resetLiveSyncForTests?.();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
});

afterEach(() => resetLiveSyncForTests?.());

describe('live database restore gate', () => {
  it('closes a frame that arrives while a restore holds the gate, with 1001', async () => {
    const socket = new TestSocket();
    const user: AuthUser = { id: 'teacher-1', username: 'teacher', role: 'teacher', teacherId: 1 };
    handleWebSocketConnection(socket as never, user, 'Lehrkraft');

    expect(tryBeginRestore()).toBe(true);
    try {
      await socket.receive({ type: 'SUBSCRIBE_CLASS', payload: { classId: 3 } });

      expect(socket.closeCode).toBe(1001);
      expect(socket.closeReason).toBe('database restore in progress');
      // The frame must not have been processed: no replies, no subscribe side effects.
      expect(socket.messages).toEqual([]);
    } finally {
      endRestore();
    }
  });
});

describe('live UPDATE_RATING subject validation', () => {
  it('rejects an unknown subject before class lookup or database access', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'Astronomie',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültiges Unterrichtsfach.' });
  });

  it('echoes a safe mutation id when rejecting a live rating before database access', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'Astronomie',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        clientMutationId: 'mutation-1',
      },
    });

    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Ungültiges Unterrichtsfach.',
      clientMutationId: 'mutation-1',
    });
  });

  it('accepts a known legacy alias and then applies the class-room gate', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'SD',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
      },
    });

    expect(socket.messages).toContainEqual({
      type: 'ERROR',
      message: 'Sie haben diese Klasse nicht geöffnet.',
    });
  });

  it('rejects malformed expectedVersion instead of silently defaulting to version 1', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 1.5,
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültige Bewertungsversion.' });
  });

  it('rejects a live rating write with no expectedVersion', async () => {
    const socket = new TestSocket();
    handleWebSocketConnection(socket, {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    }, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültige Bewertungsversion.' });
  });

  it('rejects a non-string subject instead of silently defaulting the write to Deutsch', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 123,
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültiges Unterrichtsfach.' });
  });

  it('rejects a live rating write with no subject instead of silently defaulting to Deutsch', async () => {
    const socket = new TestSocket();
    handleWebSocketConnection(socket, {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    }, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültiges Unterrichtsfach.' });
  });

  it('rejects unknown UPDATE_RATING fields before room authorization or database access', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        privilege: 'admin',
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Unbekanntes Feld in Bewertung.' });
  });

  it('bounds the ignored criterionId retained for client compatibility', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'UPDATE_RATING',
      payload: {
        classId: 1,
        pupilId: 2,
        subjectCode: 'D',
        itemKey: 'org_1',
        rating: '+',
        expectedVersion: 0,
        criterionId: 'x'.repeat(37),
      },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültige Bewertungsnachricht.' });
  });

  it('rejects unknown SUBSCRIBE_CLASS fields before class lookup', async () => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({
      type: 'SUBSCRIBE_CLASS',
      payload: { classId: 1, role: 'admin' },
    });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültige Klassenanmeldung.' });
  });

  it('ignores unknown event payloads without changing room membership', async () => {
    const { getRoomSizes } = await import('./live-sync.js');
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({ type: 'UNRECOGNIZED_EVENT', payload: { classId: 1 } });

    expect(getRoomSizes()).toEqual({});
    expect(socket.messages).toEqual([]);
  });

  it.each(['1junk', 1.5, 2147483648])('rejects malformed class identifiers on subscribe: %s', async (classId) => {
    const socket = new TestSocket();
    const user: AuthUser = {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    };
    handleWebSocketConnection(socket, user, 'Lehrkraft');

    await socket.receive({ type: 'SUBSCRIBE_CLASS', payload: { classId } });

    expect(socket.messages).toContainEqual({ type: 'ERROR', message: 'Ungültige Klassen-ID.' });
  });

  it('drops messages once the socket bucket is empty, reports RATE_LIMITED once, then closes after repeated violations', async () => {
    const socket = new TestSocket();
    handleWebSocketConnection(socket, {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    }, 'Lehrkraft');

    // The default burst is 40; consume it with messages that have no side effects.
    for (let i = 0; i < 40; i += 1) {
      await socket.receive({ type: 'UNRECOGNIZED_EVENT', payload: {} });
    }
    expect(socket.messages).toEqual([]);

    // The next message is dropped and the client is told once.
    await socket.receive({ type: 'UNRECOGNIZED_EVENT', payload: {} });
    expect(socket.messages).toContainEqual(
      expect.objectContaining({ type: 'ERROR', code: 'RATE_LIMITED' }),
    );

    // Twenty consecutive violations close the socket with 1008.
    for (let i = 0; i < 20; i += 1) {
      await socket.receive({ type: 'UNRECOGNIZED_EVENT', payload: {} });
    }
    expect(socket.closeCode).toBe(1008);
    expect(socket.closeReason).toBe('rate limit exceeded');
  });

  it('closes a deactivated teacher\u2019s socket with 1008 on the next message', async () => {
    vi.mocked(getPersistedUserSessionState).mockResolvedValueOnce({
      sessionVersion: 0,
      mustChangePassword: false,
      teacherActive: false,
    });
    const socket = new TestSocket();
    handleWebSocketConnection(socket, {
      id: 'teacher-1',
      username: 'teacher',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
    }, 'Lehrkraft');

    await socket.receive({ type: 'UNRECOGNIZED_EVENT', payload: {} });

    expect(socket.messages).toContainEqual(
      expect.objectContaining({ type: 'ERROR', code: 'ACCOUNT_DEACTIVATED' }),
    );
    expect(socket.closeCode).toBe(1008);
  });
});

describe('live-sync warm-cache query budgets and invalidation (real guards & rounds)', () => {
  it('runs 0 DB statements on warm CELL_FOCUS, <= 4 statements on warm UPDATE_RATING, and re-queries after cache invalidation', async () => {
    const { getTableName } = await import('drizzle-orm');
    const { config } = await import('../config.js');
    const { invalidatePupilCache } = await import('../lib/guards.js');

    const prevDeadline = config.submissionDeadline;
    (config as { submissionDeadline: Date }).submissionDeadline = new Date('2099-01-01T00:00:00.000Z');

    let statementCount = 0;
    let pupilArchived = false;
    let itemVersion = 1;

    const makeSelect = () => {
      let tableName = '';
      const query: any = {
        from: (table: unknown) => {
          try {
            tableName = getTableName(table as never);
          } catch {
            tableName = 'unknown';
          }
          return query;
        },
        where: () => query,
        orderBy: () => query,
        limit: async () => {
          statementCount += 1;
          switch (tableName) {
            case 'school_classes':
              return [{ id: 101, name: '1A', grade: 1, headTeacher1: null, headTeacher2: null }];
            case 'teachers':
              return [{ id: 1, shortName: 'TEA', fullName: 'Teacher One', active: true }];
            case 'observation_rounds':
              return [{ id: 'round-1', isLocked: false, createdAt: new Date() }];
            case 'class_round_locks':
              return [{ roundId: 'round-1', classId: 101, isLocked: false }];
            case 'pupils':
              return [{ id: 501, classId: 101, fullName: 'Max Mustermann', isArchived: pupilArchived }];
            case 'evaluations':
              return [{ id: 'eval-1', roundId: 'round-1', pupilId: 501, classId: 101, subjectCode: 'D', isSubmitted: false }];
            case 'evaluation_items':
              return [{ id: 'item-1', evaluationId: 'eval-1', itemKey: 'org_1', rating: '+', version: itemVersion, updatedAt: new Date() }];
            case 'assessment_rubrics':
              return [{ id: 'rubric-1', isActive: true, allowedRatings: ['-', 'o', '+', '++', 'n.b.'], createdAt: new Date() }];
            default:
              return [];
          }
        },
        then: (onFulfilled: (v: unknown[]) => unknown) => {
          statementCount += 1;
          let rows: unknown[] = [];
          switch (tableName) {
            case 'teaching_assignments':
              rows = [{ subjectName: 'Deutsch', subjectCode: 'D' }];
              break;
            case 'pupil_subject_teachers':
              rows = [{ pupilId: 501, teacherId: 1 }];
              break;
            case 'rubric_criteria':
              rows = [{ id: 'crit-1', rubricId: 'rubric-1', items: [{ key: 'org_1' }] }];
              break;
            default:
              rows = [];
          }
          return Promise.resolve(rows).then(onFulfilled);
        },
      };
      return query;
    };

    const txStub: any = {
      select: () => makeSelect(),
      execute: async () => {
        statementCount += 1;
        return { rows: [] };
      },
      insert: () => ({
        values: (vals: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              statementCount += 1;
              return [{ id: 'item-new', ...vals }];
            },
          }),
        }),
      }),
      update: () => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              statementCount += 1;
              itemVersion += 1;
              return [{ id: 'item-1', evaluationId: 'eval-1', itemKey: 'org_1', rating: vals.rating, version: itemVersion, updatedAt: new Date() }];
            },
          }),
        }),
      }),
    };

    dbHarness.select = () => makeSelect();
    dbHarness.transaction = async (cb) => cb(txStub);

    try {
      const user: AuthUser = {
        id: 'teacher-1',
        username: 'teacher',
        role: 'teacher',
        teacherId: 1,
        mustChangePassword: false,
        sessionVersion: 0,
      };
      const socket = new TestSocket();
      handleWebSocketConnection(socket, user, 'Lehrkraft');
      await socket.receive({ type: 'SUBSCRIBE_CLASS', payload: { classId: 101 } });

      // Cold focus warms guards + rubric caches
      await socket.receive({
        type: 'CELL_FOCUS',
        payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
      });

      // Warm CELL_FOCUS must execute 0 DB queries
      statementCount = 0;
      await socket.receive({
        type: 'CELL_FOCUS',
        payload: { classId: 101, pupilId: 501, itemKey: 'org_1', subjectCode: 'D' },
      });
      expect(statementCount).toBe(0);

      // Warm UPDATE_RATING must execute <= 4 DB statements (shared lock, lock check, evaluations select, item update)
      statementCount = 0;
      socket.messages.length = 0;
      await socket.receive({
        type: 'UPDATE_RATING',
        payload: {
          classId: 101,
          pupilId: 501,
          itemKey: 'org_1',
          subjectCode: 'D',
          rating: '++',
          expectedVersion: 1,
          clientMutationId: 'warm-budget-1',
        },
      });
      expect(socket.messages).toContainEqual({ type: 'RATING_ACK', clientMutationId: 'warm-budget-1' });
      expect(statementCount).toBeLessThanOrEqual(4);

      // Archiving the pupil + invalidating pupil cache must immediately reject expectedVersion === 0
      // while still allowing expectedVersion > 0 on the same cached PupilLookup.
      pupilArchived = true;
      invalidatePupilCache(501, 101);
      socket.messages.length = 0;
      await socket.receive({
        type: 'UPDATE_RATING',
        payload: {
          classId: 101,
          pupilId: 501,
          itemKey: 'org_1',
          subjectCode: 'D',
          rating: '+',
          expectedVersion: 0,
          clientMutationId: 'archived-v0',
        },
      });
      expect(socket.messages).toContainEqual({
        type: 'ERROR',
        message: 'Dieser Schüler gehört nicht zu dieser Klasse.',
        clientMutationId: 'archived-v0',
      });

      socket.messages.length = 0;
      await socket.receive({
        type: 'UPDATE_RATING',
        payload: {
          classId: 101,
          pupilId: 501,
          itemKey: 'org_1',
          subjectCode: 'D',
          rating: '+',
          expectedVersion: 2,
          clientMutationId: 'archived-v2',
        },
      });
      expect(socket.messages).toContainEqual({ type: 'RATING_ACK', clientMutationId: 'archived-v2' });
    } finally {
      dbHarness.select = null;
      dbHarness.transaction = null;
      (config as { submissionDeadline: Date }).submissionDeadline = prevDeadline;
    }
  });
});
